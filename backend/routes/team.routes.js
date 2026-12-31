import express from 'express'
import bcrypt from 'bcryptjs'
import { authenticateToken } from '../middleware/auth.middleware.js'
import { requireTenant, requireRole } from '../middleware/tenant.middleware.js'
import {
  getOrganizationMembers,
  addOrganizationMember,
  removeOrganizationMember,
  getUserByEmail,
  createUser,
  getUserById,
  getOrganizationById,
  getAuditLogsByOrgId,
  recordAuditLog
} from '../services/db.service.js'
import { isSystemAdminUser } from '../config/secrets.js'
import { sendInviteEmail } from '../services/notify.service.js'
import { checkEntitlement } from '../services/subscription.service.js'
import { generateTempPassword, setOrganizationMemberRole } from '../services/admin.service.js'
import { removeSharesForMember, memberAccess, setServerShare, grantableServers, hasAdminRole, hasAllServers, visibleServers } from '../services/project-access.service.js'

const INVITE_ROLES = ['ADMIN', 'DEVELOPER', 'VIEWER']

/** Owners decide who is an admin: only they change roles, invite admins, or remove admins and owners. */
const isOwner = (req) => String(req.tenant.memberRole).toUpperCase() === 'OWNER' || isSystemAdminUser(req.user)

const router = express.Router()

/**
 * GET /api/team/members
 */
router.get('/members', authenticateToken, requireTenant, (req, res) => {
  try {
    const members = getOrganizationMembers(req.tenant.organizationId)
    if (!hasAdminRole(req)) return res.json({ members, canManage: false, canChangeRoles: false })
    // What each member can reach, summarised for the list
    const withAccess = members.map(m => {
      const { fullAccess, servers } = memberAccess(req, m.userId)
      const whole = servers.filter(s => s.role)
      return { ...m, access: { fullAccess, servers: whole.map(s => s.name), projects: servers.filter(s => !s.role).flatMap(s => s.projects.map(p => p.projectName)) } }
    })
    res.json({ members: withAccess, canManage: true, canChangeRoles: isOwner(req), servers: grantableServers(req).map(s => ({ id: s.id, name: s.name, address: s.ipAddress || s.hostname || '' })) })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/**
 * POST /api/team/invite { email, role, serverIds? } — serverIds: servers they get as a whole (an admin gets full control of them)
 */
router.post('/invite', authenticateToken, requireTenant, requireRole(['OWNER', 'ADMIN']), async (req, res) => {
  try {
    const { email } = req.body
    const role = String(req.body.role || 'DEVELOPER').toUpperCase()
    if (!email) {
      return res.status(400).json({ error: 'User email address is required.' })
    }
    if (!/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(String(email).trim())) {
      return res.status(400).json({ error: 'Enter a valid email address.' })
    }
    if (!INVITE_ROLES.includes(role)) {
      return res.status(400).json({ error: `Role must be one of ${INVITE_ROLES.join(', ')}.` })
    }

    if (role === 'ADMIN' && !isOwner(req)) {
      return res.status(403).json({ error: 'Only the organization owner can invite admins.' })
    }

    // Inviting someone again must not change their role
    const cleanEmail = String(email).trim().toLowerCase()
    if (getOrganizationMembers(req.tenant.organizationId).some(m => m.email.toLowerCase() === cleanEmail)) {
      return res.status(409).json({ error: `${cleanEmail} is already a member of your organization.` })
    }

    // Checked before the account is created, so a bad choice changes nothing
    const serverIds = [...new Set(Array.isArray(req.body.serverIds) ? req.body.serverIds.map(String) : [])]
    const shareable = grantableServers(req)
    if (serverIds.some(id => !shareable.some(s => s.id === id))) {
      return res.status(400).json({ error: 'One of the selected servers was not found or cannot be shared. Refresh the page and choose again.' })
    }

    // Quota check
    const entitlement = checkEntitlement(req.tenant.organizationId, 'teamMembers')
    if (!entitlement.allowed) {
      return res.status(403).json({ error: entitlement.reason })
    }

    let user = getUserByEmail(cleanEmail)
    let tempPassword = null

    if (!user) {
      // New teammates get a one-time temporary password (shown once to the inviter) so they can sign in
      tempPassword = generateTempPassword()
      user = createUser({
        fullName: cleanEmail.split('@')[0],
        email: cleanEmail,
        passwordHash: bcrypt.hashSync(tempPassword, 10),
        isVerified: false
      })
    }

    const member = addOrganizationMember({
      organizationId: req.tenant.organizationId,
      userId: user.id,
      role
    })

    // Full access to a server: Manager on every project there. A viewer's role stays read-only
    for (const id of serverIds) setServerShare(req, user.id, id, role === 'VIEWER' ? 'viewer' : 'manager')

    recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      action: 'TEAM_MEMBER_INVITED',
      resourceType: 'user',
      resourceId: user.id,
      details: { email: cleanEmail, role, servers: shareable.filter(s => serverIds.includes(s.id)).map(s => s.name) }
    })

    const mail = await sendInviteEmail({
      to: cleanEmail,
      organizationName: getOrganizationById(req.tenant.organizationId)?.name || 'your team',
      inviterName: getUserById(req.user.id)?.fullName || req.user.email || 'A teammate',
      role,
      loginUrl: `${req.protocol}://${req.get('host')}/login`,
      tempPassword
    })

    res.json({
      success: true,
      message: mail.sent
        ? `${cleanEmail} was added as ${role} and an invitation was emailed to them.`
        : `${cleanEmail} was added as ${role}, but the invitation email was not sent: ${mail.error} Share the sign-in details yourself.`,
      emailSent: mail.sent,
      member,
      tempPassword
    })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/**
 * GET /api/team/members/:userId/access → { fullAccess, servers: [{ id, name, shareable, role, projects }] }
 * PUT /api/team/members/:userId/servers/:serverId { role: 'manager' | 'viewer' | null } — every project on that server.
 * Single projects are shared through /api/projects/shares.
 */
router.get('/members/:userId/access', authenticateToken, requireTenant, (req, res) => {
  try {
    res.json({ success: true, ...memberAccess(req, req.params.userId) })
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message })
  }
})

router.put('/members/:userId/servers/:serverId', authenticateToken, requireTenant, (req, res) => {
  try {
    const role = req.body?.role || null
    const { member, server } = setServerShare(req, req.params.userId, req.params.serverId, role)
    recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      action: role ? 'SERVER_SHARED' : 'SERVER_SHARE_REVOKED',
      resourceType: 'server',
      resourceId: server.id,
      details: { member: member.email, server: server.name, role }
    })
    res.json({ success: true })
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message })
  }
})

/**
 * PUT /api/team/members/:userId/role — owner only
 */
router.put('/members/:userId/role', authenticateToken, requireTenant, requireRole(['OWNER']), (req, res) => {
  try {
    const role = String(req.body?.role || '').toUpperCase()
    if (!['OWNER', ...INVITE_ROLES].includes(role)) return res.status(400).json({ error: `Role must be one of OWNER, ${INVITE_ROLES.join(', ')}.` })
    const before = getOrganizationMembers(req.tenant.organizationId).find(m => m.userId === req.params.userId)
    if (!before) return res.status(404).json({ error: 'This person is not a member of your organization.' })
    // An organization keeps one owner: making someone else the owner turns the current one into an admin
    try {
      setOrganizationMemberRole(req.tenant.organizationId, req.params.userId, role)
    } catch (err) {
      return res.status(400).json({ error: err.message })
    }

    recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      action: 'MEMBER_ROLE_UPDATED',
      resourceType: 'user',
      resourceId: req.params.userId,
      details: { email: before.email, from: before.role, role }
    })

    res.json({ success: true, member: { ...before, role } })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/**
 * DELETE /api/team/members/:userId
 */
router.delete('/members/:userId', authenticateToken, requireTenant, requireRole(['OWNER', 'ADMIN']), (req, res) => {
  try {
    const target = getOrganizationMembers(req.tenant.organizationId).find(m => m.userId === req.params.userId)
    if (!target) return res.status(404).json({ error: 'This person is not a member of your organization.' })
    if (target.role === 'OWNER') return res.status(403).json({ error: 'The owner cannot be removed. Make someone else the owner first.' })
    if (target.role === 'ADMIN' && !isOwner(req)) return res.status(403).json({ error: 'Only the organization owner can remove admins.' })
    const removed = removeOrganizationMember(req.tenant.organizationId, req.params.userId)
    if (removed) removeSharesForMember(req.tenant.organizationId, req.params.userId)

    recordAuditLog({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
      action: 'MEMBER_REMOVED',
      resourceType: 'user',
      resourceId: req.params.userId
    })

    res.json({ success: removed })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

/**
 * GET /api/team/audit-logs
 */
router.get('/audit-logs', authenticateToken, requireTenant, (req, res) => {
  try {
    let logs = getAuditLogsByOrgId(req.tenant.organizationId)
    // Others than the owner see their own actions and those on servers they were given
    if (!hasAllServers(req) && !isSystemAdminUser(req.user)) {
      const mine = new Set(visibleServers(req.user.id, req.tenant.organizationId, req.tenant.memberRole).map(s => s.id))
      logs = logs.filter(l => l.userId === req.user.id || mine.has(l.details?.serverId) || (l.resourceType === 'server' && mine.has(l.resourceId)))
    }
    res.json({ logs })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
