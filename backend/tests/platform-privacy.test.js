import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'

// Mail and webhook logs of other organizations are for the super admin console only. Throwaway database.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-privacy-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { readDb, writeDb } = await import('../services/db.service.js')
const { signSessionToken, authenticateToken } = await import('../middleware/auth.middleware.js')
const { requireTenant } = await import('../middleware/tenant.middleware.js')
const { requireStudioAccess, requireDeployAccess } = await import('../middleware/studioAccess.middleware.js')
const routes = async (n) => (await import(`../routes/${n}.routes.js`)).default
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const PLATFORM = 'org-default'
const db = readDb()
const addUser = (id, organizationId, extra = {}) => { db.users[id] = { id, email: `${id}@example.com`, fullName: id, status: 'active', isVerified: true, organizationId, ...extra } }
addUser('root', PLATFORM, { platformRole: 'superadmin' })
addUser('padm', PLATFORM)
addUser('cust', 'org-c')
db.organizations['org-c'] = { id: 'org-c', name: 'C', ownerId: 'cust', status: 'active' }
db.organizationMembers.push(
  { id: 'p1', organizationId: PLATFORM, userId: 'root', role: 'OWNER' }, { id: 'p2', organizationId: PLATFORM, userId: 'padm', role: 'ADMIN' },
  { id: 'p3', organizationId: 'org-c', userId: 'cust', role: 'OWNER' })
// The platform admin was given one server: only that server's mail and logs are theirs, not the rest of the organization's
db.servers = { panel: { id: 'panel', name: 'panel', organizationId: PLATFORM, ipAddress: '127.0.0.1' }, given: { id: 'given', name: 'given', organizationId: PLATFORM, ipAddress: '192.0.2.8' } }
db.serverShares = [{ organizationId: PLATFORM, serverId: 'given', userId: 'padm', role: 'manager' }]
addUser('nosrv', PLATFORM)
db.organizationMembers.push({ id: 'p4', organizationId: PLATFORM, userId: 'nosrv', role: 'ADMIN' })
const rows = [[PLATFORM, 'platform.invalid'], ['org-c', 'customer.invalid'], [undefined, 'old.invalid'], [PLATFORM, 'given.invalid', 'given']]
db.emailDomains = rows.map(([organizationId, domain, serverId]) => ({ domain, organizationId, serverId, dkimSelector: 'mail' }))
db.emailAccounts = rows.map(([organizationId, domain]) => ({ id: `box-${domain}`, email: `me@${domain}`, username: 'me', domain, organizationId, status: 'active' }))
db.webhookAuditLogs = rows.map(([organizationId, domain, serverId]) => ({ id: domain, organizationId, serverId, appName: domain }))
writeDb(db)

const app = express()
app.use(express.json())
app.use('/api/studio', authenticateToken, requireTenant, requireStudioAccess, await routes('studio'))
app.use('/api/deploy', authenticateToken, requireTenant, requireDeployAccess, await routes('deploy'))
const web = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
const token = (id, opts = {}) => signSessionToken(readDb().users[id], { req: { headers: {}, ip: '127.0.0.1' }, ...opts })
const tokens = { root: token('root'), padm: token('padm'), nosrv: token('nosrv'), cust: token('cust'), viewingAsPadm: token('padm', { impersonatedBy: 'root' }) }
const call = async (who, method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${web.address().port}/api${url}`, { method, headers: { Authorization: `Bearer ${tokens[who]}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}
const EXPECTED = {
  root: ['customer.invalid', 'old.invalid', 'platform.invalid'], padm: ['given.invalid'], viewingAsPadm: ['given.invalid'], cust: ['customer.invalid']
}

await test('mail domains and mailboxes: own organization only, all for the super admin', async () => {
  for (const [who, expected] of Object.entries(EXPECTED)) {
    assert.deepStrictEqual((await call(who, 'GET', '/studio/email/domains')).body.domains.map((d) => d.domain).sort(), expected, who)
    assert.deepStrictEqual((await call(who, 'GET', '/studio/email/accounts')).body.accounts.map((a) => a.domain).sort(), expected, who)
  }
  for (const url of ['/studio/email/domains', '/studio/email/accounts', '/studio/webhooks/logs']) assert.strictEqual((await call('nosrv', 'GET', url)).status, 403, url)
})

await test('a platform organization admin cannot read, change or send from another organization\'s mailbox', async () => {
  const box = 'me@customer.invalid'
  for (const [method, url, body] of [
    ['GET', `/studio/email/messages?mailbox=${box}`], ['GET', `/studio/email/message?mailbox=${box}&id=1`], ['GET', `/studio/email/attachment?mailbox=${box}&id=1&index=0`],
    ['POST', '/studio/email/accounts/update', { emailId: box, password: 'new-password-1' }], ['POST', '/studio/email/accounts/delete', { emailId: box }],
    ['POST', '/studio/email/messages/delete', { mailbox: box, messageId: '1' }], ['POST', '/studio/email/send', { from: box, to: 'x@example.invalid', subject: 's', text: 't' }],
    ['POST', '/studio/email/domains/delete', { domain: 'customer.invalid' }]
  ]) assert.strictEqual((await call('padm', method, url, body)).status, 404, `${method} ${url}`)
  assert.strictEqual((await call('padm', 'POST', '/studio/email/domains', { domain: 'customer.invalid' })).status, 409)
  assert.strictEqual(readDb().emailAccounts.length, 4)
})

await test('webhook logs: own organization only, all for the super admin', async () => {
  for (const [who, expected] of Object.entries(EXPECTED)) {
    assert.deepStrictEqual((await call(who, 'GET', '/studio/webhooks/logs')).body.logs.map((l) => l.id).sort(), expected, who)
  }
  await call('cust', 'POST', '/deploy/webhook/secret-project', { after: 'c1' })
  const history = async (who) => (await call(who, 'GET', '/deploy/webhooks/history')).body.history.map((h) => h.projectId)
  assert.deepStrictEqual(await history('cust'), ['secret-project'])
  assert.deepStrictEqual(await history('padm'), [])
  assert.ok((await history('root')).includes('secret-project'))
})

process.exit(0)
