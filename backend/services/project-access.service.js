import path from 'path'
import net from 'net'
import crypto from 'crypto'
import { readDb, writeDb, getOrganizationMembers, getServersByOrgId } from './db.service.js'
import { isSystemAdminUser } from '../config/secrets.js'
import { isLocalServer } from './host.service.js'

/**
 * Who may do what with a project on an organization's server.
 *
 * Levels, strongest first:
 *  - 'super'   platform super admin (console session): everything, including the panel host
 *  - 'owner'   organization OWNER: every project on the organization's own servers; ADMIN: every project
 *              on the servers given to them (a 'manager' server share)
 *  - 'manager' shared with a DEVELOPER/VIEWER: deploy, restart, logs, env, files, git for that project
 *  - 'viewer'  shared read-only: status, logs, git history
 *
 * DEVELOPER/VIEWER members get in through a project share, or a server share that gives the same level
 * on every project of one server. They only see the servers they have a share on.
 *
 * A project is identified by its server and directory (projects are discovered on the server,
 * so not every project has a database record).
 */

export const SHARE_ROLES = ['manager', 'viewer']
export const ORG_ADMIN_ROLES = ['OWNER', 'ADMIN']
const RANK = { viewer: 1, manager: 2, owner: 3, super: 4 }

const httpError = (status, message) => Object.assign(new Error(message), { status })

export function normalizeProjectPath(projectPath) {
  if (!projectPath || typeof projectPath !== 'string' || !projectPath.startsWith('/')) return null
  return path.posix.resolve(projectPath)
}

export function isSuperSession(req) {
  return isSystemAdminUser(req.user) && !req.user.impersonatedBy && req.user.portal === 'console'
}

export function memberRole(req) {
  return String(req.tenant?.memberRole || '').toUpperCase()
}

/** Holds the OWNER or ADMIN role: may run the team and connect servers. Says nothing about which servers they reach. */
export function hasAdminRole(req) {
  return isSuperSession(req) || ORG_ADMIN_ROLES.includes(memberRole(req))
}

/** Sees every server of the organization: its owner. Admins only get the servers given to them. */
export function hasAllServers(req) {
  return isSuperSession(req) || memberRole(req) === 'OWNER'
}

/** Full control of one server: the owner, or an admin that server was given to. */
export function administersServer(req, serverId) {
  if (hasAllServers(req)) return true
  return memberRole(req) === 'ADMIN' && !!serverId && serverShareRole(req.user.id, req.tenant.organizationId, serverId) === 'manager'
}

/** Owner/admin rights on the selected server. */
export function isOrgAdmin(req) {
  return administersServer(req, req.tenant?.server?.id)
}

/**
 * The panel's own host is root on the platform; only super admins may touch it. Other servers of the
 * platform organization can be shared like anyone's, but only when saved by IP address: a host name
 * could point back at the panel's own machine.
 */
export function isPlatformHost(server) {
  return !server || isLocalServer(server) || !server.organizationId
    || (server.organizationId === 'org-default' && !net.isIP(String(server.ipAddress || server.hostname || '')))
}

function allShares() {
  return readDb().projectShares || []
}

export function sharesForUser(userId, organizationId, serverId = null) {
  return allShares().filter((s) => s.userId === userId && s.organizationId === organizationId && (!serverId || s.serverId === serverId))
}

export function sharesForProject(organizationId, serverId, projectPath) {
  const dir = normalizeProjectPath(projectPath)
  const db = readDb()
  return (db.projectShares || [])
    .filter((s) => s.organizationId === organizationId && s.serverId === serverId && s.projectPath === dir)
    .map((s) => {
      const u = (db.users || {})[s.userId]
      return { ...s, fullName: u ? u.fullName : 'Deleted user', email: u ? u.email : '' }
    })
}

/**
 * The caller's level for one project on the selected server, or null for no access.
 * Pass `projectPath`, or `appName` for PM2 actions: a shared member may only act on the PM2
 * processes recorded on their share.
 */
export function projectLevel(req, { projectPath = null, appName = null } = {}) {
  if (isSuperSession(req)) return 'super'
  const server = req.tenant?.server
  if (!server || isPlatformHost(server)) return null
  if (isOrgAdmin(req)) return 'owner'
  const dir = normalizeProjectPath(projectPath)
  if (!dir && !appName) return null
  const share = sharesForUser(req.user.id, req.tenant.organizationId, server.id)
    .find((s) => (!dir || s.projectPath === dir) && (!appName || (s.appNames || []).includes(String(appName))))
  const whole = !dir || isProjectDir(dir) ? serverShareRole(req.user.id, req.tenant.organizationId, server.id) : null
  return RANK[whole] > (RANK[share?.role] || 0) ? whole : share?.role || null
}

/**
 * Folders a server share covers: app folders, not the system, other people's dot folders (.ssh) or the
 * panel's own data in /opt. A project somewhere else can still be shared by itself.
 */
export function isProjectDir(dir) {
  return /^(\/var\/www|\/home\/[^/]+|\/root|\/opt|\/srv)\/[^/.][^/]*(\/|$)/.test(dir) && !/^\/(var\/www\/html|opt\/autodeploy-[^/]*)(\/|$)/.test(dir)
}

// ---------------------------------------------------------------------------------------------
// Server access
// ---------------------------------------------------------------------------------------------

export function serverShareRole(userId, organizationId, serverId) {
  return (readDb().serverShares || []).find((s) => s.userId === userId && s.organizationId === organizationId && s.serverId === serverId)?.role || null
}

/** The organization's servers this member may see: all for the owner, else those given to them (whole or one project). */
export function visibleServers(userId, organizationId, role, servers = getServersByOrgId(organizationId)) {
  if (String(role || '').toUpperCase() === 'OWNER') return servers
  const ids = new Set([...(readDb().serverShares || []), ...allShares()]
    .filter((s) => s.userId === userId && s.organizationId === organizationId).map((s) => s.serverId))
  return servers.filter((s) => ids.has(s.id))
}

function requireShareableMember(req, userId) {
  if (!hasAdminRole(req)) throw httpError(403, 'Only organization owners and admins can manage access.')
  const member = getOrganizationMembers(req.tenant.organizationId).find((m) => m.userId === userId)
  if (!member) throw httpError(404, 'This person is not a member of your organization.')
  return member
}

/** The organization's servers that can be shared with members (never the platform host). */
export function shareableServers(organizationId) {
  return getServersByOrgId(organizationId).filter((s) => !isPlatformHost(s))
}

/** The shareable servers the caller may hand out: an admin can only pass on servers they were given. */
export function grantableServers(req) {
  return shareableServers(req.tenant.organizationId).filter((s) => administersServer(req, s.id))
}

/** Gives a member whole servers without further checks: a server an admin just connected, or an owner stepping down to admin. */
export function giveServers(organizationId, userId, serverIds, grantedBy) {
  const db = readDb()
  db.serverShares = (db.serverShares || []).filter((s) => !(s.organizationId === organizationId && s.userId === userId && serverIds.includes(s.serverId)))
  for (const serverId of serverIds) db.serverShares.push({ organizationId, serverId, userId, role: 'manager', grantedBy, grantedAt: new Date().toISOString() })
  writeDb(db)
}

/** An admin keeps access to the server they just connected. */
export function giveToCreator(req, serverId) {
  if (!hasAllServers(req) && memberRole(req) === 'ADMIN') giveServers(req.tenant.organizationId, req.user.id, [serverId], req.user.id)
}

/** One member's access to each of the organization's servers and the projects shared with them. */
export function memberAccess(req, userId) {
  const member = requireShareableMember(req, userId)
  const orgId = req.tenant.organizationId
  const projects = sharesForUser(userId, orgId)
  return {
    fullAccess: String(member.role).toUpperCase() === 'OWNER',
    isAdmin: String(member.role).toUpperCase() === 'ADMIN',
    // An admin only learns about, and hands out, the servers they were given
    servers: getServersByOrgId(orgId).filter((s) => administersServer(req, s.id)).map((s) => ({
      id: s.id,
      name: s.name,
      address: s.ipAddress || s.hostname || '',
      shareable: !isPlatformHost(s),
      role: serverShareRole(userId, orgId, s.id),
      projects: projects.filter((p) => p.serverId === s.id).map(({ id, projectPath, projectName, role }) => ({ id, projectPath, projectName, role }))
    }))
  }
}

/** Gives a member every project on a server ('manager' | 'viewer'), or takes that away (role null). */
export function setServerShare(req, userId, serverId, role) {
  const member = requireShareableMember(req, userId)
  const orgId = req.tenant.organizationId
  const server = getServersByOrgId(orgId).find((s) => s.id === serverId)
  if (!server || !administersServer(req, serverId)) throw httpError(404, 'Server not found.')
  const memberIs = String(member.role).toUpperCase()
  if (memberIs === 'ADMIN' && !hasAllServers(req)) throw httpError(403, 'Only the organization owner can change which servers an admin has.')
  if (role !== null && !SHARE_ROLES.includes(role)) throw httpError(400, 'role must be "manager", "viewer" or null.')
  if (role) {
    if (isPlatformHost(server)) throw httpError(403, 'The server this panel runs on cannot be shared.')
    if (memberIs === 'OWNER') throw httpError(400, `${member.email} is the organization owner and already has access to every server.`)
    if (memberIs === 'ADMIN' && role !== 'manager') throw httpError(400, 'Admins have full control of the servers they are given. Change their role to Viewer for read-only access.')
  }
  const db = readDb()
  const mine = (s) => s.organizationId === orgId && s.userId === userId && s.serverId === serverId
  db.serverShares = (db.serverShares || []).filter((s) => !mine(s))
  if (role) db.serverShares.push({ organizationId: orgId, serverId, userId, role, grantedBy: req.user.id, grantedAt: new Date().toISOString() })
  writeDb(db)
  return { member, server }
}

export function hasLevel(level, required) {
  return !!level && RANK[level] >= RANK[required]
}

/**
 * Adds `access` to each discovered project and drops the ones the caller can't see.
 */
export function filterProjectsForUser(req, projects) {
  return projects
    .map((p) => ({ ...p, access: projectLevel(req, { projectPath: p.path || p.projectPath }) }))
    .filter((p) => p.access)
}

export function grantShare(req, { projectPath, appNames = [], projectName, userId, role }) {
  if (!isOrgAdmin(req)) throw httpError(403, 'Only organization owners and admins can share projects.')
  const server = req.tenant?.server
  if (!server) throw httpError(400, 'Select a server first.')
  // Organization members never reach the platform host, so a share there would grant nothing
  if (isPlatformHost(server)) throw httpError(403, 'Projects on the server this panel runs on cannot be shared.')
  const dir = normalizeProjectPath(projectPath)
  if (!dir) throw httpError(400, 'A valid absolute projectPath is required.')
  if (!SHARE_ROLES.includes(role)) throw httpError(400, 'role must be "manager" or "viewer".')

  const orgId = req.tenant.organizationId
  const member = getOrganizationMembers(orgId).find((m) => m.userId === userId)
  if (!member) throw httpError(400, 'Projects can only be shared with members of your organization. Invite them from Team first.')
  if (ORG_ADMIN_ROLES.includes(String(member.role).toUpperCase())) throw httpError(400, `${member.email} is an organization ${member.role} and has full control of the servers given to them. Choose their servers on the Team page.`)
  if (userId === req.user.id) throw httpError(400, 'You cannot share a project with yourself.')

  const db = readDb()
  if (!db.projectShares) db.projectShares = []
  const now = new Date().toISOString()
  const names = (Array.isArray(appNames) ? appNames : [appNames]).map(String).filter((n) => /^[a-zA-Z0-9._-]{1,100}$/.test(n)).slice(0, 20)
  let share = db.projectShares.find((s) => s.organizationId === orgId && s.serverId === server.id && s.projectPath === dir && s.userId === userId)
  if (share) {
    Object.assign(share, { role, updatedAt: now, appNames: names.length ? names : share.appNames || [], projectName: projectName || share.projectName || null })
  } else {
    share = {
      id: `shr-${crypto.randomBytes(8).toString('hex')}`,
      organizationId: orgId,
      serverId: server.id,
      projectPath: dir,
      appNames: names,
      projectName: projectName ? String(projectName).slice(0, 100) : path.posix.basename(dir),
      userId,
      role,
      grantedBy: req.user.id,
      grantedAt: now
    }
    db.projectShares.push(share)
  }
  writeDb(db)
  return { share, member }
}

function requireOwnShare(req, shareId) {
  const share = allShares().find((s) => s.id === shareId)
  if (!share || (share.organizationId !== req.tenant.organizationId && !isSuperSession(req))) throw httpError(404, 'Share not found.')
  if (!administersServer(req, share.serverId)) throw httpError(403, 'Only the owner and admins of this server can change its project sharing.')
  return share
}

export function updateShareRole(req, shareId, role) {
  const share = requireOwnShare(req, shareId)
  if (!SHARE_ROLES.includes(role)) throw httpError(400, 'role must be "manager" or "viewer".')
  const db = readDb()
  const saved = db.projectShares.find((s) => s.id === share.id)
  saved.role = role
  saved.updatedAt = new Date().toISOString()
  writeDb(db)
  return saved
}

export function revokeShare(req, shareId) {
  const share = requireOwnShare(req, shareId)
  const db = readDb()
  db.projectShares = db.projectShares.filter((s) => s.id !== share.id)
  writeDb(db)
  return share
}

/** Called when someone leaves an organization so their server and project access goes with them. */
export function removeSharesForMember(organizationId, userId) {
  const db = readDb()
  const others = (list) => (list || []).filter((s) => !(s.organizationId === organizationId && s.userId === userId))
  db.projectShares = others(db.projectShares)
  db.serverShares = others(db.serverShares)
  writeDb(db)
}
