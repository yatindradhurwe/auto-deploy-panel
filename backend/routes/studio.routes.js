import express from 'express'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { authenticateToken } from '../middleware/auth.middleware.js'
import { isSystemAdminUser } from '../config/secrets.js'
import { hostFor, getHost, publicServer, isLocalServer, forgetHost, testServerConnection, q, runGit, GIT_AS_OWNER } from '../services/host.service.js'
import { discoverProjects } from '../services/project-discovery.service.js'
import { assertEntitlement } from '../services/subscription.service.js'
import { issueTerminalTicket } from '../services/terminal.service.js'
import { updateProject, deleteProject } from '../services/project-ops.service.js'
import { validateResourceOwnership } from '../middleware/tenant.middleware.js'
import { filterProjectsForUser, sharesForUser, projectLevel, hasLevel, isSuperSession, isPlatformHost, visibleServers, serverShareRole, administersServer, giveToCreator, hasAllServers } from '../services/project-access.service.js'
import { loadSettings, saveSection, checkPwa } from '../services/project-settings.service.js'
import { fetchPreview, frameBlockReason, injectBaseHref, escapeHtml } from '../services/preview-proxy.service.js'
import {
  readDb,
  getProjectsByOrgId,
  getServerById,
  getServersByOrgId,
  createServer,
  updateServer,
  deleteServer,
  getUserSettings,
  getProjectAutoUpdateConfig,
  saveProjectAutoUpdateConfig,
  getAllProjectAutoUpdateConfigs,
  getWebhookAuditLogs,
  purgeProjectAndRelatedResources,
  recordAuditLog
} from '../services/db.service.js'
import { executeProjectAutoUpdate } from '../services/autoupdate.service.js'
import * as mail from '../services/mail.service.js'
import { belongsToServer } from '../services/server-scope.service.js'
import * as dnsProvider from '../services/dns-provider.service.js'
import * as projectAgent from '../services/project-agent.service.js'
import * as mobileApp from '../services/mobile-app.service.js'
import {
  getRealHostMetrics,
  getRealPm2Processes,
  getRealSslCertificates,
  getRealCronJobs
} from '../services/server.service.js'
import { getServerHealth, cacheSizes, runMaintenanceTask } from '../services/maintenance.service.js'
import {
  discoverDatabases,
  listTables,
  getTableData,
  runQuery,
  insertRow,
  deleteRow,
  createTable,
  dropTable,
  connectionProjectPaths,
  exportDatabase,
  importDatabase,
  changeCredentials,
  createDatabase,
  dropDatabase,
  connectExternalDatabase,
  migrateToLocal
} from '../services/database.service.js'
import { initUpload, appendChunk, completeUpload, getReadyUpload } from '../services/upload.service.js'

import {
  listAllSupabaseAndDatabases,
  getSupabaseProjectDetails,
  restartSupabaseService,
  rotateSupabaseKeys,
  manageGoTrueUser,
  manageStorageBucket,
  deleteSupabaseStack,
  enrichProjectsWithDatabaseInfo,
  attachSelfHostedDatabase,
  publishStackNginx,
  domainScheme,
  stackAppName,
  cleanDomain
} from '../services/supabase-management.service.js'
import { setupSupabaseStack } from '../services/supabase-stack.service.js'

const router = express.Router()

// Hostnames only (e.g. app.example.com) — blocks path traversal and config/shell injection via the domain field
const DOMAIN_REGEX = /^(?!-)[a-zA-Z0-9-]{1,63}(?<!-)(\.(?!-)[a-zA-Z0-9-]{1,63}(?<!-))+$/
const BRANCH_REGEX = /^[a-zA-Z0-9._\/-]{1,100}$/
const PANEL_PM2_NAME = process.env.PANEL_PM2_NAME || 'auto-deploy-panel'

/**
 * Wraps a route: resolves the selected server's executor (X-Server-Id) and turns errors into JSON.
 */
const withHost = (fn) => async (req, res) => {
  try {
    await fn(req, res, fn.length >= 3 ? hostFor(req) : undefined)
  } catch (err) {
    if (!res.headersSent) res.status(err.status || 500).json({ success: false, error: err.message })
  }
}

/** The selected server's auto-update and webhook entries. Older entries name only the project, so its settings decide. */
function serverWebhookLogs(req) {
  const configs = getAllProjectAutoUpdateConfigs()
  return getWebhookAuditLogs().filter(l => belongsToServer(l.serverId ? l : { ...l, serverId: configs[l.appName]?.serverId }, req.tenant?.server))
}

/** Auto-update settings are stored by project name: the server that already uses the name, when it is not the selected one. */
function otherServersConfig(req, appName) {
  const config = getAllProjectAutoUpdateConfigs()[appName]
  if (!config || belongsToServer(config, req.tenant?.server)) return null
  return config.serverId ? (getServerById(config.serverId)?.name || 'another server') : 'another server'
}

const PANEL_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const LOCAL_SERVER_IDS = new Set(['srv-default', 'srv-001', 'srv-default-node', 'local', undefined, null, ''])

/**
 * A project directory that must exist on the selected server. Never falls back to another
 * folder (the panel runs from /var/www, the parent of every site).
 */
async function resolveProjectDir(host, projectPath) {
  if (!projectPath || typeof projectPath !== 'string') return null
  const dir = path.posix.resolve(projectPath)
  const st = await host.stat(dir)
  return st?.isDirectory ? dir : null
}

async function requireProjectDir(host, projectPath) {
  const dir = await resolveProjectDir(host, projectPath)
  if (!dir) throw Object.assign(new Error(`Project directory not found on ${host.label}: ${projectPath || '(none)'}`), { status: 400 })
  return dir
}

/**
 * Top-level and system directories that must never be deleted from the file manager.
 */
function isProtectedPath(targetPath) {
  const resolved = path.posix.resolve(targetPath)
  const depth = resolved.split('/').filter(Boolean).length
  return depth < 3 || /^\/(etc|usr|bin|sbin|lib|lib64|boot|proc|sys|dev)(\/|$)/.test(resolved)
}

/**
 * The .env file the project actually uses: first of .env, .env.production, .env.local, else .env
 */
async function findEnvFile(host, projectDir) {
  for (const f of ['.env', '.env.production', '.env.local']) {
    const p = `${projectDir}/${f}`
    if (await host.exists(p)) return p
  }
  return `${projectDir}/.env`
}

/** Projects recorded for this server in db.json (from deployments), scoped to the organization. */
function registeredProjectsFor(server, orgId, isSuper) {
  const all = Object.values(readDb().projects || {})
  return all.filter(p => {
    if (!isSuper && orgId && p.organizationId && p.organizationId !== orgId) return false
    if (!server) return LOCAL_SERVER_IDS.has(p.serverId)
    if (p.serverId === server.id) return true
    return isLocalServer(server) && LOCAL_SERVER_IDS.has(p.serverId)
  })
}

async function discoverServerProjects(req, host) {
  const server = req.tenant?.server || null
  const registered = registeredProjectsFor(server, req.tenant?.organizationId, isSuperAdminUser(req))
  return discoverProjects(host, registered, { panelRoot: host.isLocal ? PANEL_ROOT : null })
}

/**
 * Projects the caller may see, each with its `access` level (super/owner/manager/viewer).
 */
function visibleProjects(req, projects) {
  if (req.studioAccess?.level === 'super') return projects.map(p => ({ ...p, access: 'super' }))
  return filterProjectsForUser(req, projects)
}

/** Shared members only see the PM2 processes of projects shared with them. */
function visibleProcesses(req, processes) {
  if (req.studioAccess?.level !== 'member') return processes
  if (serverShareRole(req.user.id, req.tenant.organizationId, req.tenant.server?.id)) return processes
  const names = new Set(sharesForUser(req.user.id, req.tenant.organizationId, req.tenant.server?.id).flatMap(s => s.appNames || []))
  return processes.filter(p => names.has(p.name))
}

/**
 * Live metrics and apps of one server, never throwing: unreachable servers are reported as offline.
 * `projects` is every app on the server; pass the result through withVisibleApps before sending it.
 */
const metricsCache = new Map() // server id -> { at, data }
const metricsPending = new Map() // server id -> check in progress, shared by everyone asking
function serverStatus(server, { fresh = false } = {}) {
  const key = server?.id || 'local'
  const cached = metricsCache.get(key)
  if (!fresh && cached && Date.now() - cached.at < 10000) return cached.data
  if (!metricsPending.has(key)) metricsPending.set(key, checkServer(server, key, cached).finally(() => metricsPending.delete(key)))
  return metricsPending.get(key)
}

async function checkServer(server, key, cached) {
  let data
  try {
    const host = getHost(server)
    const [metrics, projects] = await Promise.race([
      Promise.all([
        getRealHostMetrics(host),
        discoverProjects(host, registeredProjectsFor(server, null, true), { panelRoot: host.isLocal ? PANEL_ROOT : null }).then(uniqueProjects)
      ]),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out after 12s')), 12000))
    ])
    data = { status: 'online', cpu: metrics.cpu, ram: metrics.memory, disk: metrics.disk, os: metrics.osType, nodeVersion: metrics.nodeVersion, uptimeSeconds: metrics.uptimeSeconds, cpuCores: metrics.cpuCores, totalRamMb: metrics.totalRamMb, projects, lastSeen: new Date().toISOString(), error: null }
  } catch (err) {
    data = { status: 'offline', cpu: null, ram: null, disk: null, projects: null, error: err.message, lastSeen: cached?.data?.lastSeen || null }
  }
  metricsCache.set(key, { at: Date.now(), data })
  return data
}

/** Server status with the apps this caller may see. The panel's own host gives other users only the numbers. */
export function withVisibleApps(req, server, { projects, ...status }) {
  if (!projects) return { ...status, activeApps: null, totalApps: null, apps: [] }
  const numbersOnly = !isSuperSession(req) && isPlatformHost(server)
  const visible = numbersOnly ? projects : filterProjectsForUser({ ...req, user: req.user, tenant: { ...req.tenant, server } }, projects)
  return {
    ...status,
    activeApps: visible.filter(p => p.status === 'active').length,
    totalApps: visible.length,
    apps: numbersOnly ? [] : visible.map(({ name, domain, status: state }) => ({ name, domain, status: state }))
  }
}

function orgServers(req) {
  const servers = isSuperAdminUser(req) && req.tenant?.organizationId === 'org-default'
    ? Object.values(readDb().servers || {}).filter(s => s.organizationId === 'org-default' || !s.organizationId)
    : visibleServers(req.user.id, req.tenant?.organizationId, isSuperAdminUser(req) ? 'OWNER' : req.tenant?.memberRole)
  return servers
}

/**
 * GET & POST /api/studio/servers — every connected server with live status and load.
 */
router.all('/servers', withHost(async (req, res) => {
  const servers = orgServers(req)
  const list = await Promise.all(servers.map(async s => ({ ...publicServer(s), ...withVisibleApps(req, s, await serverStatus(s)) })))
  res.json({ success: true, servers: list, activeServerId: req.tenant?.serverId || null })
}))

/**
 * POST /api/studio/servers/scan — fresh metrics + PM2 processes for the selected server.
 */
router.post('/servers/scan', withHost(async (req, res, host) => {
  const server = req.tenant?.server || null
  const status = withVisibleApps(req, server, await serverStatus(server, { fresh: true }))
  if (status.status !== 'online') return res.status(502).json({ success: false, error: status.error })
  const processes = await getRealPm2Processes(host)
  res.json({
    success: true,
    message: `Scanned ${host.label}.`,
    server: { ...(server ? publicServer(server) : { id: 'local', name: host.label }), ...status, cpuUsage: status.cpu, ramUsage: status.ram, diskUsage: status.disk },
    processes
  })
}))

/**
 * Helper to verify if user is Super Admin
 */
const isSuperAdminUser = (req) => isSystemAdminUser(req.user) && !req.user.impersonatedBy

function serverInput(body) {
  const host = String(body.ipAddress || body.host || body.hostname || '').trim()
  if (!/^[A-Za-z0-9.:-]{1,255}$/.test(host)) throw Object.assign(new Error('Enter the server IP address or hostname.'), { status: 400 })
  const port = Number(body.port) || 22
  if (port < 1 || port > 65535) throw Object.assign(new Error('Invalid SSH port.'), { status: 400 })
  const username = String(body.username || 'root').trim()
  if (!/^[a-z_][a-z0-9_.-]{0,31}$/i.test(username)) throw Object.assign(new Error('Invalid SSH username.'), { status: 400 })
  return {
    name: String(body.name || host).trim().slice(0, 80),
    ipAddress: host,
    hostname: String(body.hostname || host).trim(),
    port,
    username,
    password: body.password || '',
    sshKey: body.sshKey || '',
    domain: String(body.domain || '').trim()
  }
}

/**
 * POST /api/studio/servers/test — checks SSH credentials without saving anything.
 */
router.post('/servers/test', withHost(async (req, res) => {
  const input = serverInput(req.body)
  if (!input.password && !input.sshKey && !isLocalServer(input)) throw Object.assign(new Error('Enter the SSH password or private key.'), { status: 400 })
  const info = await testServerConnection(input)
  res.json({ success: true, ...info, local: isLocalServer(input) })
}))

/**
 * POST /api/studio/servers/add — verifies SSH access, then saves the server.
 */
router.post('/servers/add', withHost(async (req, res) => {
  const input = serverInput(req.body)
  if (!input.password && !input.sshKey && !isLocalServer(input)) throw Object.assign(new Error('Enter the SSH password or private key.'), { status: 400 })
  if (isLocalServer(input) && !isSuperAdminUser(req)) throw Object.assign(new Error('This address is the platform host and cannot be added as your server.'), { status: 403 })
  const orgId = req.tenant?.organizationId || 'org-default'
  if (getServersByOrgId(orgId).some(s => s.ipAddress === input.ipAddress && Number(s.port || 22) === input.port)) {
    throw Object.assign(new Error(`${input.ipAddress} is already connected.`), { status: 409 })
  }
  if (!isSuperAdminUser(req)) assertEntitlement(orgId, 'servers')
  const info = await testServerConnection(input)
  const created = createServer({
    ...input,
    organizationId: orgId,
    createdBy: req.user?.id || null,
    serverType: 'vps',
    authType: input.sshKey ? 'ssh_key' : 'password',
    os: info.os,
    status: 'online'
  })
  giveToCreator(req, created.id)
  res.json({ success: true, message: `Connected to ${created.name} (${info.os}).`, server: { ...publicServer(created), ...info } })
}))

/**
 * POST /api/studio/servers/update — rename or change credentials (re-tested before saving).
 */
router.post('/servers/update', withHost(async (req, res) => {
  const server = getServerById(req.body.serverId || req.body.id)
  if (!server || !validateResourceOwnership(server, req) || !administersServer(req, server.id)) throw Object.assign(new Error('Server not found.'), { status: 404 })
  const input = serverInput({ ...server, ...req.body, password: req.body.password || server.password, sshKey: req.body.sshKey || server.sshKey })
  if (isLocalServer(input) && !isSuperAdminUser(req)) throw Object.assign(new Error('This address is the platform host and cannot be used as your server.'), { status: 403 })
  if (req.body.password || req.body.sshKey || input.ipAddress !== server.ipAddress || input.port !== Number(server.port || 22) || input.username !== server.username) {
    await testServerConnection(input)
  }
  const updated = updateServer(server.id, input)
  forgetHost(server.id)
  metricsCache.delete(server.id)
  res.json({ success: true, message: 'Server updated.', server: publicServer(updated) })
}))

/**
 * POST /api/studio/servers/delete — disconnects a server (nothing on the server is touched).
 */
router.post('/servers/delete', withHost(async (req, res) => {
  const server = getServerById(req.body.serverId || req.body.id)
  if (!server || !validateResourceOwnership(server, req) || !administersServer(req, server.id)) throw Object.assign(new Error('Server not found.'), { status: 404 })
  if (isLocalServer(server)) throw Object.assign(new Error('This is the server the panel itself runs on; it cannot be removed.'), { status: 400 })
  deleteServer(server.id)
  forgetHost(server.id)
  metricsCache.delete(server.id)
  res.json({ success: true, message: `${server.name} disconnected. Its apps keep running.` })
}))

/**
 * POST /api/studio/maintenance/health — live CPU (sampled over 1s), memory, disks, top processes and services.
 */
router.post('/maintenance/health', withHost(async (req, res, host) => {
  res.json({ success: true, server: host.label, isPanelHost: host.isLocal, health: await getServerHealth(host) })
}))

/**
 * POST /api/studio/maintenance/caches — bytes held by each clean-able cache.
 */
router.post('/maintenance/caches', withHost(async (req, res, host) => {
  res.json({ success: true, caches: await cacheSizes(host) })
}))

/**
 * POST /api/studio/maintenance/run — runs one fixed maintenance task ({ task, service? }).
 */
router.post('/maintenance/run', withHost(async (req, res, host) => {
  const { task, service } = req.body || {}
  const server = req.tenant?.server || null
  const result = await runMaintenanceTask(host, server?.id || 'local', String(task || ''), { service })
  recordAuditLog({
    organizationId: req.tenant?.organizationId,
    userId: req.user?.id,
    action: 'SERVER_MAINTENANCE',
    resourceType: 'server',
    resourceId: server?.id || 'local',
    ip: req.headers['x-real-ip'] || req.ip,
    details: { server: host.label, task, service: service || null, success: result.success, freedBytes: result.freedBytes }
  })
  if (task === 'reboot' && server) metricsCache.delete(server.id)
  res.status(result.success ? 200 : 500).json({ ...result, error: result.success ? undefined : result.output || 'Task failed.' })
}))

/**
 * GET & POST /api/studio/ssl/certificates
 */
router.all('/ssl/certificates', withHost(async (req, res, host) => {
  res.json({ success: true, certificates: await getRealSslCertificates(host) })
}))

/**
 * GET & POST /api/studio/cron/list
 */
router.all('/cron/list', withHost(async (req, res, host) => {
  const jobs = await getRealCronJobs(host)
  res.json({ success: true, cronJobs: jobs, jobs })
}))

/**
 * GET /api/studio/webhooks/logs
 */
router.get('/webhooks/logs', (req, res) => {
  const orgId = req.tenant?.organizationId || 'org-default'
  const logs = serverWebhookLogs(req)

  // Only the super admin console sees other organizations' entries (and old ones saved without an organization)
  if (!isSuperSession(req)) {
    return res.json({ success: true, logs: logs.filter(l => l.organizationId === orgId) })
  }

  res.json({ success: true, logs })
})

/**
 * GET & POST /api/studio/logs/telemetry
 */
router.all('/logs/telemetry', (req, res) => {
  res.json({
    success: true,
    logs: [
      { timestamp: new Date().toISOString(), level: 'INFO', service: 'auto-deploy-backend', message: 'HTTP GET /api/studio/server-metrics 200 OK - 12ms' }
    ]
  })
})

const previewErrorPage = (url, message) => `<!doctype html><meta charset="utf-8">
<div style="font-family: system-ui, sans-serif; padding: 30px; background: #07090E; color: #38BDF8; min-height: 100vh; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;">
  <h2 style="color: #F43F5E; margin: 0 0 10px 0;">Preview unavailable</h2>
  <p style="color: #94A3B8; max-width: 480px; font-size: 13px; line-height: 1.6;">
    Could not load <strong style="color: #E2E8F0;">${escapeHtml(url)}</strong>: ${escapeHtml(message)}.
    If the app was just deployed or restarted, give it a moment and refresh.
  </p>
  <a href="${escapeHtml(url)}" target="_blank" rel="noreferrer" style="margin-top: 20px; padding: 10px 22px; background: linear-gradient(to right, #06B6D4, #4F46E5); color: white; border-radius: 12px; text-decoration: none; font-weight: bold; font-size: 12px;">
    Open website in a new tab ↗
  </a>
</div>`

/**
 * GET /api/studio/preview-check?url=
 * Where a project URL ends up and whether the browser can show it in an iframe directly
 */
router.get('/preview-check', async (req, res) => {
  const panelHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim()
  try {
    const r = await fetchPreview(req.query.url, { allowPrivate: isSuperSession(req), readBody: false })
    const blockReason = frameBlockReason(r.headers, panelHost)
    res.json({ success: true, reachable: true, status: r.status, finalUrl: r.finalUrl, embeddable: !blockReason, blockReason })
  } catch (err) {
    res.json({ success: true, reachable: false, embeddable: false, error: err.message })
  }
})

/**
 * GET /api/studio/preview-proxy?url=
 * Serves a project page from the panel's origin, for sites that can't be framed directly
 * (plain-http sites on the https panel, X-Frame-Options / frame-ancestors).
 * The page runs sandboxed in an opaque origin so it can never touch the panel's session.
 */
router.get('/preview-proxy', async (req, res) => {
  const target = String(req.query.url || '')
  res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals')
  // The URL carries the session token: never send it on to the previewed site's assets
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  try {
    const r = await fetchPreview(target, { allowPrivate: isSuperSession(req) })
    const contentType = r.headers['content-type'] || 'text/html; charset=utf-8'
    res.status(r.status || 200).setHeader('Content-Type', contentType)
    if (contentType.toLowerCase().includes('text/html')) return res.send(injectBaseHref(r.body.toString('utf-8'), r.finalUrl))
    res.send(r.body)
  } catch (err) {
    res.status(502).setHeader('Content-Type', 'text/html; charset=utf-8')
    res.send(previewErrorPage(target, err.message))
  }
})

function getCandidateScore(proj) {
  let score = 0
  const normP = (proj.path || '').toLowerCase()
  const folderName = path.basename(normP)
  const dom = (proj.domain || '').toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./i, '')

  if (dom && (folderName === dom || dom.includes(folderName) || folderName.includes(dom.replace(/\.[a-z]+$/, '')))) {
    score += 100
  }
  if (proj.repoName && dom && proj.repoName.toLowerCase().includes(dom.replace(/\.[a-z]+$/, ''))) {
    score += 50
  }
  if (normP.includes('-prd') || normP.includes('production') || normP.includes('/var/www/')) {
    score += 30
  }
  if (folderName === 'app' || folderName === 'html' || folderName === 'test') {
    score -= 80
  }
  return score
}

/** One entry per domain (the best matching folder) and per folder. */
function uniqueProjects(discovered) {
  const domainMap = new Map()
  const pathMap = new Map()
  for (const p of discovered) {
    const dom = p.domain ? p.domain.trim().toLowerCase().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '') : null
    if (!dom) {
      if (!pathMap.has(p.path)) pathMap.set(p.path, p)
      continue
    }
    const existing = domainMap.get(dom)
    if (!existing || getCandidateScore(p) > getCandidateScore(existing)) domainMap.set(dom, p)
  }
  return [...new Map([...domainMap.values(), ...pathMap.values()].map(p => [p.path, p])).values()]
}

/**
 * GET & POST /api/studio/projects
 * Projects on the selected server (discovered live + recorded deployments), one per domain/folder
 */
router.all('/projects', withHost(async (req, res, host) => {
  const server = req.tenant?.server || null
  const projects = uniqueProjects(await discoverServerProjects(req, host))
    .map(p => ({ ...p, organizationId: req.tenant?.organizationId || 'org-default', serverId: server?.id || 'srv-default', serverName: server?.name || host.label }))
  const enriched = await enrichProjectsWithDatabaseInfo(host, projects)
  res.json({ success: true, projects: visibleProjects(req, enriched), server: server ? publicServer(server) : null })
}))

/**
 * GET & POST /api/studio/server-metrics
 */
router.all('/server-metrics', withHost(async (req, res, host) => {
  const [metrics, processes] = await Promise.all([getRealHostMetrics(host), getRealPm2Processes(host)])
  const server = req.tenant?.server
  res.json({
    success: true,
    server: { ...metrics, host: server?.ipAddress || server?.hostname || '127.0.0.1', name: server?.name || host.label, status: 'online' },
    processes: visibleProcesses(req, processes)
  })
}))

/**
 * GET & POST /api/studio/projects/realtime-fetch — rescan (same data as /projects, never cached)
 */
router.all('/projects/realtime-fetch', withHost(async (req, res, host) => {
  const projects = visibleProjects(req, (await discoverServerProjects(req, host)).map(p => ({ ...p, organizationId: req.tenant?.organizationId || 'org-default', serverId: req.tenant?.server?.id || 'srv-default' })))
  res.json({ success: true, message: `Found ${projects.length} projects on ${host.label}.`, projects })
}))

/**
 * POST /api/studio/git/status
 */
router.post('/git/status', withHost(async (req, res, host) => {
  const dir = await resolveProjectDir(host, req.body.projectPath)
  if (!dir) return res.json({ success: false, branch: 'main', modifiedCount: 0, raw: 'Project directory not found' })
  const r = await host.exec(`${GIT_AS_OWNER}G status --short && G branch --show-current`, { cwd: dir })
  if (r.code !== 0) return res.json({ success: false, branch: 'main', modifiedCount: 0, raw: 'Not a git repo' })
  const lines = r.stdout.trim().split('\n')
  const branch = lines.pop() || 'main'
  const modifiedFiles = lines.filter(l => l.trim())
  res.json({ success: true, branch, modifiedCount: modifiedFiles.length, modifiedFiles })
}))

/**
 * Where pull/push talk to: a github.com origin with the caller's own GitHub token (each user works
 * with their own connected account, never with credentials someone left in the remote), else origin.
 */
async function gitRemoteFor(req, host, dir) {
  const r = await runGit(host, dir, ['remote', 'get-url', 'origin'])
  const url = (r.code === 0 ? r.stdout.trim() : '').replace(/^https:\/\/[^@/]+@/, 'https://')
  const token = (getUserSettings(req.user?.id)?.githubToken || '').trim().replace(/^(bearer|token) /i, '')
  return token && /^https:\/\/github\.com\//.test(url) ? url.replace(/^https:\/\//, `https://x-access-token:${token}@`) : 'origin'
}
const redactGit = (t) => {
  const text = String(t || '').replace(/(https:\/\/)[^@\s/]+@/g, '$1***@')
  return /Authentication failed|could not read Username|Repository not found|terminal prompts disabled/i.test(text)
    ? `${text}\nGitHub refused access. Connect your own GitHub account (Project Settings → Git Repository) with access to this repository.`
    : text
}

/**
 * POST /api/studio/git/pull
 */
router.post('/git/pull', withHost(async (req, res, host) => {
  const dir = await requireProjectDir(host, req.body.projectPath)
  const branch = req.body.branch || (await runGit(host, dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout?.trim() || 'main'
  if (!BRANCH_REGEX.test(branch)) return res.status(400).json({ success: false, error: 'Invalid branch name' })
  const r = await runGit(host, dir, ['-c', 'credential.helper=', 'pull', '--ff-only', await gitRemoteFor(req, host, dir), branch], { timeout: 300000 })
  if (r.code !== 0) return res.status(500).json({ success: false, error: redactGit(r.stderr || r.stdout) })
  res.json({ success: true, message: 'Git Pull completed successfully', output: redactGit(r.stdout) })
}))

/**
 * POST /api/studio/git/push — add, commit (message passed as one argument), push
 */
router.post('/git/push', withHost(async (req, res, host) => {
  const { commitMessage = 'update from studio ide', branch = 'main' } = req.body
  const dir = await requireProjectDir(host, req.body.projectPath)
  if (!BRANCH_REGEX.test(branch)) return res.status(400).json({ success: false, error: 'Invalid branch name' })
  const add = await runGit(host, dir, ['add', '.'])
  if (add.code !== 0) return res.status(500).json({ success: false, error: add.stderr })
  const commit = await runGit(host, dir, ['commit', '-m', String(commitMessage)])
  if (commit.code !== 0 && !/nothing to commit|working tree clean/.test(commit.stdout)) return res.status(500).json({ success: false, error: commit.stdout || commit.stderr })
  const push = await runGit(host, dir, ['-c', 'credential.helper=', 'push', await gitRemoteFor(req, host, dir), branch], { timeout: 300000 })
  if (push.code !== 0) return res.status(500).json({ success: false, error: redactGit(push.stderr || push.stdout) })
  res.json({ success: true, message: 'Git Push completed successfully', output: redactGit([commit.stdout, push.stdout, push.stderr].filter(Boolean).join('\n')) || 'Already up to date.' })
}))

/**
 * POST /api/studio/git/pull-and-update — pull, install/build and reload the app on the selected server
 */
router.post('/git/pull-and-update', withHost(async (req, res, host) => {
  const { projectPath, appName, branch } = req.body
  const logs = []
  const onLog = (text, isError = false) => logs.push({ text, isError, timestamp: new Date().toISOString() })
  try {
    const result = await updateProject(host, {
      projectPath,
      appName,
      branch,
      githubToken: (getUserSettings(req.user?.id)?.githubToken || '').trim()
    }, onLog)
    res.json({ success: true, message: `${result.message}${host.isLocal ? '' : ` (${host.label})`}`, output: logs.map(l => l.text).join(''), logs })
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: `Update failed: ${err.message}`, output: logs.map(l => l.text).join(''), logs })
  }
}))

/**
 * POST /api/studio/projects/delete — removes PM2 app, nginx site, database and files on the selected server
 */
router.post('/projects/delete', withHost(async (req, res, host) => {
  const { appName, projectPath, domain, dbName, deletePm2 = true, deleteFiles = true, deleteNginx = true, deleteDb = true } = req.body
  const result = await deleteProject(host, { appName, projectPath, domain, dbName, deletePm2, deleteFiles, deleteNginx, deleteDb, registered: registeredProjectsFor(req.tenant?.server || null, req.tenant?.organizationId, isSuperAdminUser(req)) })
  purgeProjectAndRelatedResources(appName, projectPath, domain)
  await mail.syncMailConfig().catch(e => console.error('[MAIL SYNC]', e.message))
  res.json({ success: true, message: result.message, output: result.output })
}))

const dbHandler = (fn) => withHost(async (req, res, host) => {
  res.json({ success: true, ...(await fn(req.body || {}, req, host)) })
})

/**
 * GET & POST /api/studio/databases
 * Every project on the selected server with the databases it uses, plus databases not tied to a project
 */
router.all('/databases', dbHandler((body, req, host) =>
  discoverDatabases(host, { force: body.refresh === true || req.query.refresh === '1', registered: registeredProjectsFor(req.tenant?.server || null, req.tenant?.organizationId, isSuperAdminUser(req)) })))

router.post('/databases/tables', dbHandler(async (body, req, host) => ({ tables: await listTables(host, body.connectionId) })))
router.post('/databases/table-data', dbHandler((body, req, host) => getTableData(host, body.connectionId, body)))
router.post('/databases/query', dbHandler((body, req, host) => runQuery(host, body.connectionId, body.query)))
router.post('/databases/insert-row', dbHandler((body, req, host) => insertRow(host, body.connectionId, body)))
router.post('/databases/delete-row', dbHandler((body, req, host) => deleteRow(host, body.connectionId, body)))
router.post('/databases/create-table', dbHandler((body, req, host) => createTable(host, body.connectionId, body)))
router.post('/databases/drop-table', dbHandler((body, req, host) => dropTable(host, body.connectionId, body)))

/** Export, import and credential changes need owner rights, or manager rights on a project using the database. */
async function requireDbManager(req, host, connectionId) {
  if (['super', 'owner'].includes(req.studioAccess?.level)) return
  const paths = await connectionProjectPaths(host, connectionId)
  if (!paths.some(p => hasLevel(projectLevel(req, { projectPath: p }), 'manager'))) {
    throw Object.assign(new Error('You need manager access to this project to export, import or change database credentials.'), { status: 403 })
  }
}

/** POST /api/studio/databases/export { connectionId, schemaOnly? } → .sql.gz download (.archive.gz for MongoDB) */
router.post('/databases/export', withHost(async (req, res, host) => {
  await requireDbManager(req, host, req.body.connectionId)
  const dump = await exportDatabase(host, req.body.connectionId, { schemaOnly: req.body.schemaOnly === true })
  res.download(dump.localPath, dump.fileName, () => { dump.cleanup().catch(() => {}) })
}))

// Chunked dump upload for import: /databases/uploads → /:id/chunk?offset=N → /:id/complete
router.post('/databases/uploads', dbHandler((body, req) => initUpload({ kind: 'database', name: body.name, size: body.size }, req.user?.id)))
router.post('/databases/uploads/:id/chunk', async (req, res) => {
  try {
    res.json({ success: true, ...(await appendChunk(req.params.id, req.query.offset, req, req.user?.id)) })
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message, expectedOffset: err.expectedOffset })
  }
})
router.post('/databases/uploads/:id/complete', dbHandler((body, req) => completeUpload(req.params.id, req.user?.id)))

/** POST /api/studio/databases/import { connectionId, uploadId } */
router.post('/databases/import', dbHandler(async (body, req, host) => {
  await requireDbManager(req, host, body.connectionId)
  return importDatabase(host, body.connectionId, getReadyUpload(body.uploadId, req.user?.id, 'database'))
}))

/** POST /api/studio/databases/credentials { connectionId, newUser?, newPassword?, adminUser?, adminPassword?, restart } */
router.post('/databases/credentials', dbHandler(async (body, req, host) => {
  await requireDbManager(req, host, body.connectionId)
  return changeCredentials(host, body.connectionId, body)
}))

/** POST /api/studio/databases/create { engine, name, user?, password?, adminUser?, adminPassword? } */
router.post('/databases/create', dbHandler((body, req, host) => createDatabase(host, body)))

/** POST /api/studio/databases/delete { connectionId, confirm, dropUser?, adminUser?, adminPassword? } — backs up, then drops */
router.post('/databases/delete', dbHandler(async (body, req, host) => {
  await requireDbManager(req, host, body.connectionId)
  return dropDatabase(host, body.connectionId, body)
}))

/** A project on the selected server that the caller manages; its .env is about to be written. */
async function requireManagedProject(req, host, projectPath) {
  const dir = path.posix.resolve(String(projectPath || '/'))
  const { projects } = await discoverDatabases(host, { registered: registeredProjectsFor(req.tenant?.server || null, req.tenant?.organizationId, isSuperAdminUser(req)) })
  if (!projects.some(p => p.path === dir)) throw Object.assign(new Error(`Project not found on ${host.label}: ${projectPath || '(none)'}`), { status: 404 })
  if (!['super', 'owner'].includes(req.studioAccess?.level) && !hasLevel(projectLevel(req, { projectPath: dir }), 'manager')) {
    throw Object.assign(new Error('You need manager access to this project to change its database connection.'), { status: 403 })
  }
  return dir
}

/** POST /api/studio/databases/connect-external { projectPath, url, envKey?, replace?, restart? } — e.g. a Supabase database */
router.post('/databases/connect-external', dbHandler(async (body, req, host) => {
  const projectPath = await requireManagedProject(req, host, body.projectPath)
  return connectExternalDatabase(host, { ...body, projectPath })
}))

/** POST /api/studio/databases/migrate { connectionId, name, user, password, targetProjectPath?, includeAuth?, restart? } — external PostgreSQL → this server */
router.post('/databases/migrate', dbHandler(async (body, req, host) => {
  await requireDbManager(req, host, body.connectionId)
  const targetProjectPath = body.targetProjectPath ? await requireManagedProject(req, host, body.targetProjectPath) : null
  return migrateToLocal(host, body.connectionId, { ...body, targetProjectPath })
}))

// =========================================================================
// SELF-HOSTED SUPABASE & DATABASE STACK MANAGEMENT ROUTES
// =========================================================================

/**
 * Supabase stacks are server-wide services that hold JWT secrets and service keys: only the
 * platform super admin and organization owners/admins may list or change them.
 */
function requireStackAdmin(req) {
  if (!['super', 'owner'].includes(req.studioAccess?.level)) {
    throw Object.assign(new Error('Only organization owners and admins can manage self-hosted Supabase stacks.'), { status: 403 })
  }
}
const stackHandler = (fn) => dbHandler((body, req, host) => { requireStackAdmin(req); return fn(body, req, host) })

/**
 * GET & POST /api/studio/supabase/projects
 * Lists all self-hosted Supabase instances and server databases on the selected host
 */
router.all('/supabase/projects', stackHandler((body, req, host) =>
  listAllSupabaseAndDatabases(host, {
    force: body.refresh === true || req.query.refresh === '1',
    registered: registeredProjectsFor(req.tenant?.server || null, req.tenant?.organizationId, isSuperAdminUser(req))
  })
))

/**
 * POST /api/studio/supabase/projects/create { appName, domain, dbName?, dbUser?, dbPassword?, auth? }
 * Deploys a new self-hosted Supabase stack (Auth, REST, Storage) on a new PostgreSQL database,
 * served by nginx at https?://<domain>/{auth,rest,storage,functions}/v1
 */
router.post('/supabase/projects/create', stackHandler(async (body, req, host) => {
  const appName = stackAppName(String(body.appName || '').trim().toLowerCase())
  if (await host.exists(`/opt/autodeploy-supabase/apps/${appName}/stack.json`)) throw Object.assign(new Error(`A Supabase stack named "${appName}" already exists.`), { status: 409 })
  const domain = cleanDomain(body.domain)
  if (!domain) throw Object.assign(new Error('Enter the domain the Supabase API will be served on (e.g. api.example.com), pointed at this server.'), { status: 400 })

  const dbName = String(body.dbName || appName.replace(/-/g, '_')).trim()
  const dbUser = String(body.dbUser || dbName).trim()
  const dbPassword = String(body.dbPassword || crypto.randomBytes(18).toString('base64url'))
  await createDatabase(host, { engine: 'postgresql', name: dbName, user: dbUser, password: dbPassword })

  const scheme = await domainScheme(host, domain)
  const result = await setupSupabaseStack(host, {
    appName,
    publicUrl: `${scheme}://${domain}`,
    projectDir: `/var/www/${appName}`,
    db: { name: dbName, user: dbUser, password: dbPassword },
    ref: crypto.randomBytes(8).toString('hex'),
    auth: body.auth || {},
    onLog: (msg) => console.log(`[Supabase Deploy ${appName}] ${String(msg).trim()}`)
  })
  const published = await publishStackNginx(host, appName, result.ports, { domain, functions: (result.functions || []).length > 0 })
  const { jwtSecret, gateway, locations, ...project } = result
  return { project: { ...project, notes: [...(result.notes || []), ...published.notes] } }
}))

/**
 * POST /api/studio/supabase/projects/details
 * Fetch complete stack details (tables, GoTrue auth users, storage buckets, ports, credentials)
 */
router.post('/supabase/projects/details', stackHandler((body, req, host) => getSupabaseProjectDetails(host, body.appName)))

/**
 * POST /api/studio/supabase/projects/restart
 * Restart PM2 service(s) for a Supabase project
 */
router.post('/supabase/projects/restart', stackHandler((body, req, host) => restartSupabaseService(host, body.appName, body.service || 'all')))

/**
 * POST /api/studio/supabase/projects/keys/rotate
 * Rotate JWT secret and mint new anon and service_role keys
 */
router.post('/supabase/projects/keys/rotate', stackHandler((body, req, host) => rotateSupabaseKeys(host, body.appName)))

/**
 * POST /api/studio/supabase/projects/users
 * Manage GoTrue auth users (create, delete, update password)
 */
router.post('/supabase/projects/users', stackHandler((body, req, host) => manageGoTrueUser(host, body.appName, body.action, body.payload || {})))

/**
 * POST /api/studio/supabase/projects/buckets
 * Manage Supabase storage buckets (create, delete)
 */
router.post('/supabase/projects/buckets', stackHandler((body, req, host) => manageStorageBucket(host, body.appName, body.action, body.payload || {})))

/**
 * POST /api/studio/supabase/projects/delete { appName, confirm, dropDatabase? }
 * Delete Supabase stack and clean up services; dropDatabase backs the database up, then drops it
 */
router.post('/supabase/projects/delete', stackHandler((body, req, host) => deleteSupabaseStack(host, body.appName, { confirm: body.confirm, dropDb: body.dropDatabase === true })))

/**
 * POST /api/studio/projects/attach-database
 * { projectPath, mode: supabase|postgresql|mysql|existing, dbName, dbUser, dbPassword, domain?, existingApp?, restart? }
 * Gives an existing project a database or Supabase stack on this server and points its .env at it.
 * Needs manager access to the project; creating or linking a Supabase stack needs owner rights.
 */
router.post('/projects/attach-database', dbHandler(async (body, req, host) => {
  const projectPath = await requireManagedProject(req, host, body.projectPath)
  if (body.mode === 'supabase' || body.mode === 'existing') requireStackAdmin(req)
  return attachSelfHostedDatabase(host, { ...body, projectPath, restart: body.restart !== false })
}))


const TREE_SKIP = ['node_modules', '.git', 'dist', '.user_uploaded', 'chunks']
const MAX_EDIT_BYTES = 10 * 1024 * 1024

const resolveIn = (projectPath, p) => (path.posix.isAbsolute(p) || !projectPath ? path.posix.normalize(p) : path.posix.resolve(projectPath, p))

/**
 * Project settings (Settings in the project studio). Body: { projectPath, domain, appNames, ... }
 * Shared members may only touch the PM2 processes on their share.
 */
function allowedAppNames(req, appNames) {
  const names = (Array.isArray(appNames) ? appNames : []).map(String).filter(n => /^[a-zA-Z0-9._-]{1,100}$/.test(n))
  if (['super', 'owner'].includes(req.studioAccess?.level)) return names
  return names.filter(n => projectLevel(req, { projectPath: req.body.projectPath, appName: n }))
}

router.post('/project-settings/get', withHost(async (req, res, host) => {
  const dir = await requireProjectDir(host, req.body.projectPath)
  const domain = String(req.body.domain || '').trim().toLowerCase() || null
  const data = await loadSettings(host, req.tenant?.server || null, dir, domain)
  const names = allowedAppNames(req, req.body.appNames)
  const procs = names.length ? (await getRealPm2Processes(host)).filter(p => names.includes(p.name)) : []
  res.json({
    success: true,
    ...data,
    processes: procs.map(p => ({ name: p.name, status: p.status })),
    access: req.studioAccess?.level,
    canEditServer: ['super', 'owner'].includes(req.studioAccess?.level)
  })
}))

/** Checks whether the live site is installable as an app (manifest, service worker, HTTPS, icons). */
router.post('/project-settings/pwa-check', withHost(async (req, res, host) => {
  await requireProjectDir(host, req.body.projectPath)
  res.json({ success: true, ...(await checkPwa(host, String(req.body.domain || '').trim().toLowerCase())) })
}))

/** One click: create no-reply@<project domain> on this panel's mail server and write the app's SMTP settings. */
router.post('/project-settings/email-auto', withHost(async (req, res, host) => {
  if (!['super', 'owner'].includes(req.studioAccess?.level)) return res.status(403).json({ success: false, error: 'Only organization owners and admins can create mailboxes.' })
  const dir = await requireProjectDir(host, req.body.projectPath)
  const domain = String(req.body.domain || '').trim().toLowerCase()
  const box = await withMailScope(req, (orgId) => mail.provisionAppMailbox(domain, orgId), { anyServer: true })
  const { smtp } = box
  await saveSection(host, req.tenant?.server || null, dir, {
    section: 'email',
    values: { SMTP_HOST: smtp.host, SMTP_PORT: String(smtp.port), SMTP_SECURE: 'false', SMTP_USER: smtp.user, SMTP_PASS: smtp.pass, MAIL_FROM: smtp.user },
    domain, userId: req.user.id, level: req.studioAccess?.level
  })
  const names = allowedAppNames(req, req.body.appNames)
  for (const n of names) await host.run('pm2', ['restart', n, '--update-env'], { timeout: 60000 })
  const dns = box.autoDns
  const dnsNote = !box.dnsConnected
    ? 'Connect your DNS provider in Email → Domains & DNS so this domain\'s email records are added automatically.'
    : dns?.error ? `DNS: ${dns.error}` : 'Email DNS records are published.'
  res.json({ success: true, email: box.email, message: `App email ready: sends as ${box.email} through ${smtp.host}:587. SMTP settings written to .env${names.length ? ` and ${names.join(', ')} restarted` : ''}. ${dnsNote}` })
}))

router.post('/project-settings/save', withHost(async (req, res, host) => {
  const dir = await requireProjectDir(host, req.body.projectPath)
  const { section, values = {}, restart = false } = req.body
  const domain = String(req.body.domain || '').trim().toLowerCase() || null
  const names = allowedAppNames(req, req.body.appNames)

  // Publishing status: start or stop the project's PM2 processes
  if (section === 'publishing') {
    const action = values.status === 'offline' ? 'stop' : 'start'
    if (!names.length) return res.status(400).json({ success: false, error: 'This project has no PM2 process to start or stop.' })
    if (host.isLocal && action === 'stop' && names.includes(PANEL_PM2_NAME)) return res.status(400).json({ success: false, error: 'Refusing to stop the control panel itself.' })
    const outputs = []
    for (const n of names) {
      const r = await host.run('pm2', [action === 'start' ? 'restart' : 'stop', n], { timeout: 60000 })
      if (r.code !== 0) return res.status(500).json({ success: false, error: r.stderr || r.stdout })
      outputs.push(n)
    }
    await host.run('pm2', ['save'])
    return res.json({ success: true, message: `${outputs.join(', ')} ${action === 'start' ? 'is online' : 'stopped'}.` })
  }

  const githubToken = section === 'git' ? (getUserSettings(req.user?.id)?.githubToken || '').trim() : ''
  const result = await saveSection(host, req.tenant?.server || null, dir, { section, values, domain, userId: req.user.id, level: req.studioAccess?.level, githubToken })
  // .env changes reach a running Node app only after a restart
  if (restart && names.length) {
    for (const n of names) await host.run('pm2', ['restart', n, '--update-env'], { timeout: 60000 })
    result.applied.push(`Restarted ${names.join(', ')}`)
  }
  res.json({ success: true, message: result.applied.join('. ') + '.', ...result })
}))

/**
 * Native Android & iOS app (React Native) built from the project's website — mobile-app.service.
 * Body: { projectPath, domain, name, ... }. Owners and super admins only: builds install SDKs on
 * the server and push to GitHub with the caller's own account.
 */
const mobileRoute = (fn) => withHost(async (req, res, host) => {
  if (!['super', 'owner'].includes(req.studioAccess?.level)) return res.status(403).json({ success: false, error: 'Only organization owners and admins can build the mobile app.' })
  const dir = await requireProjectDir(host, req.body.projectPath)
  const domain = String(req.body.domain || '').trim().toLowerCase()
  if (!DOMAIN_REGEX.test(domain)) return res.status(400).json({ success: false, error: 'Give this project a domain (with SSL) first: the app opens the website.' })
  const ctx = { server: req.tenant?.server || null, dir, domain, project: { domain, name: String(req.body.name || '') }, token: (getUserSettings(req.user?.id)?.githubToken || '').trim() }
  await fn(req, res, host, ctx)
})

const sendDownload = (res, file) => res.download(file.localPath, file.fileName, () => { file.cleanup().catch(() => {}) })

router.post('/mobile-app/get', mobileRoute(async (req, res, host, c) => {
  res.json({ success: true, ...mobileApp.getMobileApp(c.server, c.dir, c.project), githubConnected: !!c.token })
}))

router.post('/mobile-app/save', mobileRoute(async (req, res, host, c) => {
  const config = mobileApp.saveMobileApp(c.server, c.dir, c.project, req.body.values || {}, req.user.id)
  res.json({ success: true, config, message: 'App settings saved. Build again to put them in the app.' })
}))

router.post('/mobile-app/source', mobileRoute(async (req, res, host, c) => {
  sendDownload(res, await mobileApp.sourceZip(host, c.server, c.dir, c.domain))
}))

router.post('/mobile-app/github/connect', mobileRoute(async (req, res, host, c) => {
  const github = await mobileApp.connectRepo(c.server, c.dir, c.token, { ...req.body, userId: req.user.id })
  res.json({ success: true, github, message: `Connected to ${github.owner}/${github.repo}.` })
}))

router.post('/mobile-app/github/disconnect', mobileRoute(async (req, res, host, c) => {
  mobileApp.disconnectRepo(c.server, c.dir, req.user.id)
  res.json({ success: true, message: 'Repository unlinked. Nothing was deleted on GitHub.' })
}))

router.post('/mobile-app/github/build', mobileRoute(async (req, res, host, c) => {
  const r = await mobileApp.publishAndBuild(host, c.server, c.dir, c.domain, c.token, { platform: req.body.platform || 'all', userId: req.user.id })
  recordAuditLog({ organizationId: req.tenant?.organizationId, userId: req.user.id, action: 'mobile_app_github_build', resourceType: 'project', resourceId: c.domain, ip: req.ip, details: { platform: req.body.platform || 'all', sha: r.sha } })
  res.json({ success: true, ...r, message: `${r.pushed ? 'App source pushed and build' : 'Build'} started on GitHub Actions. Android takes about 10–15 minutes, iOS 15–25.` })
}))

router.post('/mobile-app/github/status', mobileRoute(async (req, res, host, c) => {
  res.json({ success: true, ...(await mobileApp.githubBuilds(c.server, c.dir, c.token)) })
}))

router.post('/mobile-app/github/artifact', mobileRoute(async (req, res, host, c) => {
  await mobileApp.streamArtifact(c.server, c.dir, c.token, req.body.artifactId, res)
}))

router.post('/mobile-app/server/check', mobileRoute(async (req, res, host) => {
  res.json({ success: true, ...(await mobileApp.checkServerTools(host)) })
}))

router.post('/mobile-app/server/install-tools', mobileRoute(async (req, res, host, c) => {
  await mobileApp.installServerTools(host, c.domain)
  res.json({ success: true, message: 'Installing JDK 17 and the Android SDK in the background (a few minutes).' })
}))

router.post('/mobile-app/server/build', mobileRoute(async (req, res, host, c) => {
  await mobileApp.startServerBuild(host, c.server, c.dir, c.domain, { force: !!req.body.force })
  recordAuditLog({ organizationId: req.tenant?.organizationId, userId: req.user.id, action: 'mobile_app_server_build', resourceType: 'project', resourceId: c.domain, ip: req.ip })
  res.json({ success: true, message: 'Android build started on this server. The first build downloads the SDK parts and takes 15–30 minutes; later builds are faster.' })
}))

router.post('/mobile-app/server/status', mobileRoute(async (req, res, host, c) => {
  res.json({ success: true, ...(await mobileApp.serverBuildStatus(host, c.domain)) })
}))

router.post('/mobile-app/server/download', mobileRoute(async (req, res, host, c) => {
  sendDownload(res, await mobileApp.serverDownload(host, c.domain, String(req.body.file || '')))
}))

/**
 * POST /api/studio/files/tree — whole tree in one `find` (one round trip on remote servers)
 */
router.post('/files/tree', withHost(async (req, res, host) => {
  let root = await resolveProjectDir(host, req.body.projectPath)
  if (!root) {
    if (!host.isLocal) throw Object.assign(new Error(`Project directory not found on ${host.label}`), { status: 400 })
    root = path.resolve(process.cwd(), '..')
  }
  const prune = TREE_SKIP.map(n => `-name ${q(n)}`).join(' -o ')
  const r = await host.exec(`find . -mindepth 1 -maxdepth 12 \\( ${prune} \\) -prune -o \\( -type d -printf 'd\\t0\\t%P\\n' \\) -o \\( -printf 'f\\t%s\\t%P\\n' \\) 2>/dev/null | head -n 30000`, { cwd: root, timeout: 60000 })
  const nodes = new Map([['', { children: [] }]])
  const entries = r.stdout.split('\n').filter(Boolean).map(l => l.split('\t')).filter(e => e.length === 3 && e[2])
  entries.sort((a, b) => a[2].split('/').length - b[2].split('/').length)
  for (const [type, size, rel] of entries) {
    const name = rel.split('/').pop()
    const parent = nodes.get(path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel))
    if (!parent) continue
    const node = type === 'd'
      ? { name, path: rel, fullPath: `${root}/${rel}`, type: 'directory', children: [] }
      : { name, path: rel, fullPath: `${root}/${rel}`, type: 'file', size: Number(size), ext: path.posix.extname(name).replace('.', '') }
    parent.children.push(node)
    if (type === 'd') nodes.set(rel, node)
  }
  const sortTree = (list) => {
    list.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1))
    for (const n of list) if (n.children) sortTree(n.children)
    return list
  }
  res.json({ success: true, rootPath: root, tree: sortTree(nodes.get('').children), server: host.label })
}))

/**
 * POST /api/studio/files/read
 */
router.post('/files/read', withHost(async (req, res, host) => {
  const { filePath, projectPath } = req.body
  if (!filePath) return res.status(400).json({ error: 'filePath parameter is required' })
  const target = resolveIn(projectPath, filePath)
  const st = await host.stat(target)
  if (!st || !st.isFile) return res.status(404).json({ error: `File not found: ${filePath}` })
  if (st.size > MAX_EDIT_BYTES) return res.status(413).json({ error: `File is too large to open in the editor (${Math.round(st.size / 1048576)} MB).` })
  res.json({ success: true, filePath: target, content: await host.readFile(target) })
}))

/**
 * POST /api/studio/files/save
 */
router.post('/files/save', withHost(async (req, res, host) => {
  const { filePath, projectPath, content } = req.body
  if (!filePath || content === undefined) return res.status(400).json({ error: 'filePath and content are required' })
  const target = resolveIn(projectPath, filePath)
  await host.mkdir(path.posix.dirname(target))
  await host.writeFile(target, String(content))
  res.json({ success: true, message: 'File saved successfully', filePath: target })
}))

/**
 * POST /api/studio/files/create — file or folder inside the project
 */
router.post('/files/create', withHost(async (req, res, host) => {
  const { projectPath, relativePath, type = 'file' } = req.body
  if (!projectPath || !relativePath) return res.status(400).json({ error: 'projectPath and relativePath are required' })
  const full = path.posix.resolve(projectPath, relativePath)
  if (type === 'folder' || type === 'directory') {
    await host.mkdir(full)
    return res.json({ success: true, message: `Directory '${relativePath}' created successfully`, fullPath: full })
  }
  await host.mkdir(path.posix.dirname(full))
  if (!await host.exists(full)) await host.writeFile(full, '')
  res.json({ success: true, message: `File '${relativePath}' created successfully`, fullPath: full })
}))

/**
 * POST /api/studio/files/delete
 */
router.post('/files/delete', withHost(async (req, res, host) => {
  const { filePath } = req.body
  if (!filePath) return res.status(400).json({ error: 'filePath is required' })
  const target = path.posix.normalize(filePath)
  if (!await host.exists(target)) return res.status(404).json({ error: 'File or directory not found' })
  if (isProtectedPath(target)) return res.status(400).json({ error: `Refusing to delete protected path: ${target}` })
  await host.rm(target)
  res.json({ success: true, message: 'Item deleted successfully' })
}))

/**
 * POST /api/studio/files/upload — one or more files (base64 or text) into the project
 */
router.post('/files/upload', withHost(async (req, res, host) => {
  const { projectPath, targetDir = '', files = [] } = req.body
  if (!projectPath || !Array.isArray(files) || files.length === 0) return res.status(400).json({ error: 'projectPath and non-empty files array are required' })
  const base = targetDir ? path.posix.resolve(projectPath, targetDir) : path.posix.resolve(projectPath)
  let uploadedCount = 0
  for (const f of files) {
    if (!f.relativePath) continue
    const target = path.posix.resolve(base, f.relativePath)
    await host.mkdir(path.posix.dirname(target))
    await host.writeFile(target, f.contentBase64 ? Buffer.from(f.contentBase64, 'base64') : Buffer.from(f.content || '', 'utf-8'))
    uploadedCount++
  }
  res.json({ success: true, message: `Successfully uploaded ${uploadedCount} file(s) into project`, uploadedCount })
}))

/**
 * POST /api/studio/terminal/session { projectPath? } — one-time ticket for an interactive console
 * (WebSocket /api/studio/terminal/ws, see terminal.service). With projectPath it starts in that project.
 */
router.post('/terminal/session', withHost(async (req, res, host) => {
  const { projectPath } = req.body
  let cwd = ''
  if (projectPath) {
    cwd = await resolveProjectDir(host, projectPath)
    if (!cwd) return res.status(400).json({ success: false, error: `Project directory not found: ${projectPath}` })
  }
  const { ticket, expiresIn } = issueTerminalTicket({
    userId: req.user.id,
    orgId: req.tenant?.organizationId || null,
    server: req.tenant?.server || null,
    cwd,
    label: projectPath ? path.posix.basename(cwd) : ''
  })
  res.json({ success: true, ticket, expiresIn, cwd, server: host.label })
}))

/**
 * POST /api/studio/terminal/exec — runs a shell command in the project directory on the selected server
 */
router.post('/terminal/exec', withHost(async (req, res, host) => {
  const { projectPath, command } = req.body
  if (!command || !command.trim()) return res.status(400).json({ error: 'Command is required' })
  const dir = await resolveProjectDir(host, projectPath)
  if (!dir) return res.status(400).json({ success: false, error: `Project directory not found: ${projectPath || '(none)'}`, output: '', exitCode: 1 })
  const r = await host.exec(command.trim(), { cwd: dir, timeout: 120000 })
  res.json({
    success: r.code === 0,
    output: r.stdout + (r.stderr ? `\nSTDERR:\n${r.stderr}` : ''),
    error: r.code === 0 ? null : `Command exited with code ${r.code}`,
    exitCode: r.code,
    server: host.label
  })
}))

/**
 * POST /api/studio/env/get
 */
router.post('/env/get', withHost(async (req, res, host) => {
  const dir = await resolveProjectDir(host, req.body.projectPath)
  if (!dir) return res.status(400).json({ error: 'Invalid or missing project directory' })
  const envPath = await findEnvFile(host, dir)
  const rawContent = (await host.exists(envPath)) ? await host.readFile(envPath) : ''
  const envVars = []
  for (const line of rawContent.split('\n')) {
    const t = line.trim()
    if (t && !t.startsWith('#') && t.includes('=')) {
      const i = t.indexOf('=')
      envVars.push({ key: t.slice(0, i).trim(), value: t.slice(i + 1).trim() })
    }
  }
  res.json({ success: true, envPath, rawContent, envVars })
}))

/**
 * POST /api/studio/env/save — writes back to the same file env/get loaded
 */
router.post('/env/save', withHost(async (req, res, host) => {
  const { rawContent, envVars } = req.body
  const dir = await resolveProjectDir(host, req.body.projectPath)
  if (!dir) return res.status(400).json({ error: 'Invalid project directory' })
  const envPath = await findEnvFile(host, dir)
  const content = rawContent || (Array.isArray(envVars) ? envVars.map(v => `${v.key}=${v.value}`).join('\n') : '')
  await host.writeFile(envPath, content, { mode: 0o600 })
  res.json({ success: true, message: '.env file saved successfully', envPath })
}))

/**
 * POST /api/studio/git/history
 */
router.post('/git/history', withHost(async (req, res, host) => {
  const dir = await resolveProjectDir(host, req.body.projectPath)
  if (!dir) return res.status(400).json({ error: 'Invalid project directory' })
  const r = await runGit(host, dir, ['log', '-n', '12', '--pretty=format:%h|%s|%an|%cr'])
  if (r.code !== 0) return res.json({ success: true, commits: [] })
  const commits = r.stdout.split('\n').filter(l => l.trim()).map(line => {
    const [hash, subject, author, relativeTime] = line.split('|')
    return { hash, subject, author, relativeTime }
  })
  res.json({ success: true, commits })
}))

/**
 * POST /api/studio/git/rollback
 */
router.post('/git/rollback', withHost(async (req, res, host) => {
  const { commitHash } = req.body
  const dir = await resolveProjectDir(host, req.body.projectPath)
  if (!dir || !commitHash) return res.status(400).json({ error: 'Invalid rollback parameters' })
  if (!/^[0-9a-fA-F]{4,40}$/.test(commitHash)) return res.status(400).json({ error: 'Invalid commit hash' })
  const r = await runGit(host, dir, ['reset', '--hard', commitHash])
  if (r.code !== 0) return res.status(500).json({ error: r.stderr || r.stdout })
  res.json({ success: true, message: `Successfully rolled back to commit ${commitHash}`, output: r.stdout })
}))

/**
 * POST /api/studio/pm2/control — restart, stop, reload, delete
 */
router.post('/pm2/control', withHost(async (req, res, host) => {
  const { action, processId, appName } = req.body
  const target = processId !== undefined && processId !== null ? processId : appName
  if (target === undefined || target === null || target === '' || !['restart', 'stop', 'reload', 'delete', 'start'].includes(action)) {
    return res.status(400).json({ error: 'Valid action and processId/appName are required' })
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(String(target))) return res.status(400).json({ error: 'Invalid process name' })
  if (host.isLocal && (action === 'stop' || action === 'delete') && (String(target) === PANEL_PM2_NAME || String(target) === 'all')) {
    return res.status(400).json({ error: `Refusing to ${action} '${target}': it would shut down this control panel. Use SSH instead.` })
  }
  const r = await host.run('pm2', [action, String(target)], { timeout: 60000 })
  if (r.code !== 0) return res.status(500).json({ success: false, error: r.stderr || r.stdout })
  await host.run('pm2', ['save'])
  res.json({ success: true, message: `PM2 process '${target}' executed action: ${action}`, output: r.stdout })
}))

/**
 * POST /api/studio/pm2/logs
 */
router.post('/pm2/logs', withHost(async (req, res, host) => {
  const { appName, lines = 80 } = req.body
  if (!appName) return res.status(400).json({ error: 'appName parameter is required' })
  const app = String(appName).replace(/[^a-zA-Z0-9_.-]/g, '')
  const n = Math.min(Math.max(parseInt(lines, 10) || 80, 1), 5000)
  const r = await host.run('pm2', ['logs', app, '--lines', String(n), '--nostream'], { timeout: 30000 })
  let output = r.stdout || r.stderr
  if (!output || r.code !== 0) {
    const f = await host.exec(`L="$HOME/.pm2/logs"; [ -f "$L/${app}-error.log" ] && { echo "=== ERROR LOG ==="; tail -c 2000 "$L/${app}-error.log"; }; [ -f "$L/${app}-out.log" ] && { echo "=== STDOUT LOG ==="; tail -c 3000 "$L/${app}-out.log"; }`)
    output = f.stdout || `No logs found for process ${app}`
  }
  res.json({ success: true, appName: app, logs: output.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '') })
}))

/**
 * POST /api/studio/ssl/issue — certbot --nginx -d <domain> on the selected server
 */
router.post('/ssl/issue', withHost(async (req, res, host) => {
  const { domain, email = 'admin@yjtechnosoft.com' } = req.body
  if (!domain || !DOMAIN_REGEX.test(domain)) return res.status(400).json({ error: 'Invalid domain name' })
  if (!/^[^\s@'"`$;|&<>]+@[^\s@'"`$;|&<>]+\.[a-zA-Z]{2,}$/.test(email)) return res.status(400).json({ error: 'Invalid email address' })
  const r = await host.run('certbot', ['--nginx', '-d', domain, '--non-interactive', '--agree-tos', '-m', email, '--redirect'], { timeout: 300000 })
  if (r.code !== 0) return res.status(500).json({ success: false, error: r.stderr || r.stdout })
  res.json({ success: true, message: `SSL Certificate issued successfully for ${domain}`, output: r.stdout })
}))

/**
 * POST /api/studio/nginx/config — reverse proxy site; rolled back if nginx -t rejects it
 */
router.post('/nginx/config', withHost(async (req, res, host) => {
  const { domain, proxyPort } = req.body
  const port = parseInt(proxyPort, 10)
  if (!domain || !DOMAIN_REGEX.test(domain)) return res.status(400).json({ error: 'Invalid domain name' })
  if (!Number.isInteger(port) || port < 1 || port > 65535) return res.status(400).json({ error: 'proxyPort must be a number between 1 and 65535' })

  const nginxConfig = `server {
    listen 80;
    server_name ${domain};

    location / {
        proxy_pass http://127.0.0.1:${port};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
`
  if (!await host.exists('/etc/nginx')) return res.status(400).json({ success: false, error: `nginx is not installed on ${host.label}.`, config: nginxConfig })
  const conf = `/etc/nginx/sites-available/${domain}.conf`
  const link = `/etc/nginx/sites-enabled/${domain}.conf`
  const previous = (await host.exists(conf)) ? await host.readFile(conf) : null
  const hadLink = await host.exists(link)
  await host.writeFile(conf, nginxConfig)
  if (!hadLink) await host.run('ln', ['-sf', conf, link])
  const test = await host.run('nginx', ['-t'])
  if (test.code !== 0) {
    // Never leave a broken config in place: one bad file stops nginx reloading for every site
    if (previous !== null) await host.writeFile(conf, previous)
    else await host.rm(conf)
    if (!hadLink) await host.rm(link)
    return res.status(500).json({ success: false, error: `nginx -t failed, changes rolled back:\n${test.stderr || test.stdout}`, config: nginxConfig })
  }
  const reload = await host.run('systemctl', ['reload', 'nginx'])
  if (reload.code !== 0) return res.status(500).json({ success: false, error: reload.stderr })
  const sslNote = previous && previous.includes('ssl_certificate') ? ' Re-run "Issue SSL" to restore HTTPS for this domain.' : ''
  res.json({ success: true, message: `Nginx reverse proxy for ${domain} -> http://127.0.0.1:${port} active!${sslNote}`, config: nginxConfig })
}))

/**
 * POST /api/studio/cron/save — appends a crontab entry on the selected server
 */
router.post('/cron/save', withHost(async (req, res, host) => {
  const { schedule, command } = req.body
  if (!schedule || !command) return res.status(400).json({ error: 'Schedule and command are required' })
  if (/[\r\n]/.test(schedule) || /[\r\n]/.test(command) || schedule.trim().split(/\s+/).length !== 5) {
    return res.status(400).json({ error: 'Schedule must have 5 cron fields and neither field may contain line breaks' })
  }
  const entry = `${schedule.trim()} ${command.trim()}`
  const current = await host.exec('crontab -l 2>/dev/null')
  const existing = current.code === 0 ? current.stdout : ''
  const r = await host.exec('crontab -', { input: (existing && !existing.endsWith('\n') ? existing + '\n' : existing) + entry + '\n' })
  if (r.code !== 0) return res.status(500).json({ success: false, error: r.stderr })
  res.json({ success: true, message: `Cron job added: "${entry}"`, schedule, command })
}))

/**
 * GET /api/studio/autoupdate/config/:appName
 * Get Antigravity Auto-Update configuration for a project
 */
router.get('/autoupdate/config/:appName', authenticateToken, (req, res) => {
  const { appName } = req.params
  // Another server's project of the same name: this one has no settings yet
  const saved = getProjectAutoUpdateConfig(appName)
  const config = otherServersConfig(req, appName) ? { appName, enabled: false, autoSyncInterval: 5, branch: '', gitRepoUrl: '', projectPath: `/var/www/${appName}`, host: '', webhookSecret: '', lastAutoUpdate: null, lastStatus: 'never' } : saved
  res.json({ success: true, config })
})

/**
 * POST /api/studio/autoupdate/config
 * Save Antigravity Auto-Update configuration for a project
 */
router.post('/autoupdate/config', authenticateToken, (req, res) => {
  const { appName, enabled, autoSyncInterval, branch, gitRepoUrl, projectPath } = req.body
  if (!appName || !/^[a-zA-Z0-9._-]{1,100}$/.test(String(appName))) {
    return res.status(400).json({ success: false, error: 'A valid appName is required' })
  }

  const taken = otherServersConfig(req, appName)
  if (taken) return res.status(409).json({ success: false, error: `Auto-update for a project named '${appName}' is already set up on ${taken}. Rename one of the projects' PM2 apps to use auto-update on both.` })

  const existing = getProjectAutoUpdateConfig(appName)
  const server = req.tenant?.server || null
  const interval = Number(autoSyncInterval)
  const updated = saveProjectAutoUpdateConfig(appName, {
    enabled: Boolean(enabled),
    autoSyncInterval: Number.isFinite(interval) && interval >= 0 ? interval : 5, // 0 = webhook only
    // Empty branch keeps whatever the folder tracks; never force 'main' (one repo can serve several branches)
    branch: String(branch || '').trim(),
    gitRepoUrl: gitRepoUrl || '',
    projectPath: projectPath || `/var/www/${appName}`,
    // Run against the server this was configured on, with its stored credentials
    host: server?.ipAddress || existing.host || '',
    serverId: server?.id || existing.serverId || null,
    organizationId: req.tenant?.organizationId || existing.organizationId || null,
    ownerUserId: existing.ownerUserId || req.user?.id || null,
    // GitHub webhook signing secret for this project (set it as the webhook's Secret in GitHub)
    webhookSecret: existing.webhookSecret || crypto.randomBytes(24).toString('hex')
  })

  res.json({ success: true, config: updated, message: `Antigravity Auto-Update config saved for project '${appName}'` })
})

/**
 * POST /api/studio/autoupdate/trigger-now
 * Manually trigger instant Antigravity Auto-Update for a project
 */
router.post('/autoupdate/trigger-now', authenticateToken, async (req, res) => {
  const { appName } = req.body
  if (!appName) {
    return res.status(400).json({ error: 'appName is required' })
  }
  const taken = otherServersConfig(req, appName)
  if (taken) return res.status(404).json({ success: false, error: `Auto-update for '${appName}' belongs to ${taken}. Select that server first.` })

  try {
    const result = await executeProjectAutoUpdate(appName, 'manual', { pusher: 'Studio Admin' })
    res.json(result)
  } catch (err) {
    res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * GET /api/studio/autoupdate/list
 * List all configured project auto-updaters
 */
router.get('/autoupdate/list', authenticateToken, (req, res) => {
  const configs = Object.fromEntries(Object.entries(getAllProjectAutoUpdateConfigs()).filter(([, c]) => belongsToServer(c, req.tenant?.server)))
  res.json({ success: true, configs })
})

/**
 * GET /api/studio/autoupdate/history
 * Fetch audit trail logs for auto-updates and webhooks
 */
router.get('/autoupdate/history', authenticateToken, (req, res) => {
  const history = serverWebhookLogs(req)
  res.json({ success: true, history })
})

/**
 * Domain email (Postfix + Dovecot + OpenDKIM) — see services/mail.service.js
 */
// Only the selected server's mail. Organization admins work with their own organization's; the super
// admin console, from the platform organization, with every organization's on that server
const withMailScope = (req, fn, { anyServer = false } = {}) => {
  if (req.tenant?.serverMissing) throw Object.assign(new Error('The selected server was not found. It may have been removed; select another server.'), { status: 404 })
  const orgId = req.tenant?.organizationId || 'org-default'
  return mail.withScope({ allOrganizations: isSuperSession(req) && orgId === 'org-default', server: req.tenant?.server || null, anyServer }, () => fn(orgId))
}

const mailHandler = (fn) => async (req, res) => {
  try {
    res.json({ success: true, ...(await withMailScope(req, (orgId) => fn(req, orgId))) })
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message })
  }
}

router.get('/email/status', mailHandler(async () => ({ status: await mail.getMailStatus() })))

router.get('/email/client-config', mailHandler(async () => ({ settings: mail.getClientSettings() })))

router.get('/email/domains', mailHandler(async (req, orgId) => ({ domains: mail.listDomains(orgId) })))

router.post('/email/domains', mailHandler(async (req, orgId) =>
  ({ domain: await mail.addDomain(req.body.domain, orgId), message: `Domain ${req.body.domain} added.` })))

router.post('/email/domains/update', mailHandler(async (req, orgId) =>
  ({ domain: await mail.updateDomain(req.body.domain, req.body, orgId), message: 'Domain updated.' })))

router.post('/email/domains/move', mailHandler((req, orgId) => {
  const serverId = String(req.body.serverId || '')
  if (!administersServer(req, serverId)) throw Object.assign(new Error('Choose one of the servers you have access to.'), { status: 403 })
  return mail.moveDomain(req.body.domain, serverId, orgId)
}))

router.post('/email/domains/delete', mailHandler((req, orgId) => mail.removeDomain(req.body.domain, orgId)))

router.get('/email/domains/dns', mailHandler((req, orgId) => mail.getDnsRecords(req.query.domain, orgId)))

// Connect a DNS provider once; the panel then publishes every mail domain's records itself
router.get('/email/dns-provider', mailHandler(async (req, orgId) => ({ connection: { ...dnsProvider.publicConnection(orgId), canConnect: hasAllServers(req) } })))

// The DNS account serves every server of the organization, so only the owner changes it
const requireDnsOwner = (req) => { if (!hasAllServers(req)) throw Object.assign(new Error('Only the organization owner can connect or disconnect the DNS provider.'), { status: 403 }) }

router.post('/email/dns-provider/connect', mailHandler(async (req, orgId) => {
  requireDnsOwner(req)
  const connection = await dnsProvider.connect(orgId, req.body || {}, req.user?.id)
  const domains = await mail.autoConfigureAllDns(orgId)
  return { connection, domains, message: `${connection.label} connected. Email DNS set up for ${domains.filter(d => !d.error).length} of ${domains.length} domain(s).` }
}))

router.post('/email/dns-provider/disconnect', mailHandler(async (req, orgId) => {
  requireDnsOwner(req)
  return { connection: dnsProvider.disconnect(orgId), message: 'DNS provider disconnected. Existing DNS records were not changed.' }
}))

router.post('/email/domains/auto-dns', mailHandler(async (req, orgId) =>
  ({ result: await mail.autoConfigureDns(String(req.body.domain || ''), orgId, { takeOverMx: !!req.body.takeOverMx }) })))

router.post('/email/domains/auto-dns-all', mailHandler(async (req, orgId) => {
  const domains = await mail.autoConfigureAllDns(orgId)
  return { domains, message: `Email DNS checked for ${domains.length} domain(s); ${domains.filter(d => d.error).length} need attention.` }
}))

router.get('/email/accounts', mailHandler(async (req, orgId) => ({ accounts: await mail.listAccounts(orgId) })))

router.post('/email/accounts/create', mailHandler(async (req, orgId) => {
  const account = await mail.createAccount(req.body, orgId)
  return { account, message: `Mailbox ${account.email} created.` }
}))

router.post('/email/accounts/update', mailHandler(async (req, orgId) =>
  ({ account: await mail.updateAccount(req.body.emailId, req.body, orgId), message: 'Mailbox updated.' })))

router.post('/email/accounts/delete', mailHandler((req, orgId) => mail.deleteAccount(req.body.emailId, orgId)))

router.get('/email/messages', mailHandler((req, orgId) =>
  mail.listMessages(req.query.mailbox, req.query, orgId)))

router.get('/email/message', mailHandler(async (req, orgId) =>
  ({ message: await mail.getMessage(req.query.mailbox, req.query.folder || 'inbox', req.query.id, orgId) })))

router.get('/email/attachment', async (req, res) => {
  try {
    const a = await withMailScope(req, (orgId) => mail.getAttachment(req.query.mailbox, req.query.folder || 'inbox', req.query.id, req.query.index, orgId))
    res.setHeader('Content-Type', a.contentType)
    res.setHeader('Content-Disposition', `attachment; filename="${a.filename.replace(/["\\\r\n]/g, '_')}"`)
    res.send(a.content)
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message })
  }
})

router.post('/email/read-mark', mailHandler((req, orgId) =>
  mail.markMessage(req.body.mailbox, req.body.folder || 'inbox', req.body.messageId, { read: req.body.read, flagged: req.body.flagged }, orgId)))

router.post('/email/messages/delete', mailHandler((req, orgId) =>
  mail.deleteMessage(req.body.mailbox, req.body.folder || 'inbox', req.body.messageId, orgId)))

router.post('/email/send', mailHandler((req, orgId) => mail.sendMessage(req.body, orgId)))

router.get('/email/delivery-log', mailHandler((req, orgId) => mail.getDeliveryLog(req.query, orgId)))

/**
 * Project coding agent — Claude, ChatGPT or Gemini (services/project-agent.service.js)
 */
const agentHandler = (fn) => async (req, res) => {
  try {
    res.json({ success: true, ...(await fn(req)) })
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message })
  }
}

// AI keys and models are managed from the super admin console (/api/admin/ai); organization
// sessions are metered against the organization's AI token balance.
const agentOwner = (req) => (isSuperSession(req)
  ? { organizationId: null, userId: req.user.id, metered: false }
  : { organizationId: req.tenant.organizationId, userId: req.user.id, metered: true })

router.get('/ai/agent/status', agentHandler(async (req) => ({ status: projectAgent.getPublicAgentStatus(agentOwner(req)) })))

router.get('/ai/agent/sessions', agentHandler(async (req) => {
  const host = hostFor(req)
  const dir = await resolveProjectDir(host, req.query.projectPath)
  if (!dir) throw Object.assign(new Error('Project directory not found.'), { status: 404 })
  const owner = agentOwner(req)
  return { sessions: projectAgent.listSessions(dir, host.isLocal ? null : req.tenant.server.id, owner.metered ? owner.organizationId : undefined) }
}))

router.post('/ai/agent/sessions', agentHandler(async (req) => {
  const host = hostFor(req)
  const dir = await resolveProjectDir(host, req.body.projectPath)
  if (!dir) throw Object.assign(new Error('Project directory not found.'), { status: 404 })
  if (isProtectedPath(dir)) throw Object.assign(new Error('The agent can only work inside a project directory.'), { status: 400 })
  return { session: await projectAgent.createSession(dir, req.body.projectName, req.body.provider, host.isLocal ? null : req.tenant.server, agentOwner(req)) }
}))

router.get('/ai/agent/sessions/:id', agentHandler(async (req) => ({ session: projectAgent.getSession(req.params.id) })))

router.post('/ai/agent/sessions/:id/delete', agentHandler(async (req) => projectAgent.deleteSession(req.params.id)))

/**
 * Runs one prompt and streams progress as Server-Sent Events.
 * The run continues if the browser disconnects; reopening the session shows the transcript.
 */
router.post('/ai/agent/sessions/:id/message', async (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  })
  let open = true
  res.on('close', () => { open = false })
  const emit = (ev) => { if (open) res.write(`data: ${JSON.stringify(ev)}\n\n`) }
  const heartbeat = setInterval(() => { if (open) res.write(': ping\n\n') }, 15000)
  try {
    await projectAgent.runPrompt(req.params.id, req.body.prompt, emit)
  } catch (err) {
    emit({ type: 'error', text: err.message })
    emit({ type: 'done' })
  } finally {
    clearInterval(heartbeat)
    if (open) res.end()
  }
})

router.post('/ai/agent/sessions/:id/stop', agentHandler(async (req) => projectAgent.stopSession(req.params.id)))

router.get('/ai/agent/sessions/:id/changes', agentHandler(async (req) => projectAgent.getChanges(req.params.id)))

router.post('/ai/agent/sessions/:id/revert', agentHandler(async (req) => projectAgent.revertChanges(req.params.id, req.body.file || null)))

router.post('/ai/agent/sessions/:id/deploy', agentHandler(async (req) => projectAgent.deploySession(req.params.id, req.body)))

export default router

