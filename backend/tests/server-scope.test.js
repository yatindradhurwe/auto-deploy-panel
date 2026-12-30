import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'

// Email and auto-update pages show only what belongs to the selected server. Throwaway database.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-scope-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { readDb, writeDb } = await import('../services/db.service.js')
const { signSessionToken, authenticateToken } = await import('../middleware/auth.middleware.js')
const { requireTenant } = await import('../middleware/tenant.middleware.js')
const { requireStudioAccess } = await import('../middleware/studioAccess.middleware.js')
const routes = async (n) => (await import(`../routes/${n}.routes.js`)).default
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const db = readDb()
const addUser = (id, organizationId, extra = {}) => { db.users[id] = { id, email: `${id}@example.com`, fullName: id, status: 'active', isVerified: true, organizationId, ...extra } }
addUser('root', 'org-default', { platformRole: 'superadmin' })
addUser('cust', 'org-c')
db.organizations['org-c'] = { id: 'org-c', name: 'C', ownerId: 'cust', status: 'active' }
db.organizationMembers.push({ id: 'p1', organizationId: 'org-default', userId: 'root', role: 'OWNER' }, { id: 'p3', organizationId: 'org-c', userId: 'cust', role: 'OWNER' })
db.servers = {}
for (const [id, organizationId, ipAddress] of [['panel', 'org-default', '127.0.0.1'], ['lms', 'org-default', '192.0.2.5'], ['c1', 'org-c', '192.0.2.6'], ['c2', 'org-c', '192.0.2.7']]) db.servers[id] = { id, name: id.toUpperCase(), organizationId, ipAddress }
const mailRows = [['old.invalid', 'org-default'], ['gone.invalid', 'org-default', 'removed-server'], ['lms.invalid', 'org-default', 'lms'], ['one.invalid', 'org-c', 'c1'], ['two.invalid', 'org-c', 'c2']]
db.emailDomains = mailRows.map(([domain, organizationId, serverId]) => ({ domain, organizationId, serverId, dkimSelector: 'mail' }))
db.emailAccounts = mailRows.map(([domain, organizationId]) => ({ id: domain, email: `me@${domain}`, username: 'me', domain, organizationId, status: 'active' }))
db.projectAutoUpdates = { site: { appName: 'site', serverId: 'panel', organizationId: 'org-default', enabled: true, webhookSecret: 'S' }, course: { appName: 'course', serverId: 'lms', organizationId: 'org-default', enabled: true } }
db.webhookAuditLogs = [{ id: 'w1', appName: 'site' }, { id: 'w2', appName: 'course' }, { id: 'w3', appName: 'course', serverId: 'lms' }]
writeDb(db)

const app = express()
app.use(express.json())
app.use('/api/studio', authenticateToken, requireTenant, requireStudioAccess, await routes('studio'))
const web = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
const tokens = Object.fromEntries(['root', 'cust'].map((id) => [id, signSessionToken(readDb().users[id], { req: { headers: {}, ip: '127.0.0.1' } })]))
const call = async (who, server, method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${web.address().port}/api/studio${url}`, { method, headers: { Authorization: `Bearer ${tokens[who]}`, 'Content-Type': 'application/json', 'X-Server-Id': server }, body: body && JSON.stringify(body) })
  return { status: res.status, body: await res.json() }
}
const domains = async (who, server) => (await call(who, server, 'GET', '/email/domains')).body.domains.map((d) => d.domain).sort()
const boxes = async (who, server) => (await call(who, server, 'GET', '/email/accounts')).body.accounts.map((a) => a.domain).sort()

await test('each server shows only its own mail domains and mailboxes', async () => {
  for (const [who, server, expected] of [['root', 'panel', ['gone.invalid', 'old.invalid']], ['root', 'lms', ['lms.invalid']], ['cust', 'c1', ['one.invalid']], ['cust', 'c2', ['two.invalid']]]) {
    assert.deepStrictEqual(await domains(who, server), expected, server)
    assert.deepStrictEqual(await boxes(who, server), expected, server)
  }
  assert.strictEqual((await call('cust', 'panel', 'GET', '/email/domains')).status, 403)
  assert.strictEqual((await call('root', 'nope', 'GET', '/email/domains')).status, 404, 'a removed server shows nothing')
})

await test('mail of another server cannot be opened or changed from this one', async () => {
  for (const [method, url, body] of [['GET', '/email/messages?mailbox=me@old.invalid'], ['POST', '/email/accounts/delete', { emailId: 'me@old.invalid' }], ['POST', '/email/domains/delete', { domain: 'old.invalid' }], ['POST', '/email/domains/move', { domain: 'old.invalid', serverId: 'lms' }]]) {
    assert.strictEqual((await call('root', 'lms', method, url, body)).status, 404, url)
  }
  const add = await call('root', 'panel', 'POST', '/email/domains', { domain: 'lms.invalid' })
  assert.strictEqual(add.status, 409)
  assert.match(add.body.error, /server "LMS"/)
})

await test('a domain moves with its mailboxes, only within its organization', async () => {
  assert.strictEqual((await call('root', 'panel', 'POST', '/email/domains/move', { domain: 'old.invalid', serverId: 'c1' })).status, 400)
  assert.strictEqual((await call('root', 'panel', 'POST', '/email/domains/move', { domain: 'old.invalid', serverId: 'lms' })).status, 200)
  assert.deepStrictEqual(await domains('root', 'panel'), ['gone.invalid'])
  assert.deepStrictEqual(await boxes('root', 'lms'), ['lms.invalid', 'old.invalid'])
})

await test('auto-update settings and history follow the selected server', async () => {
  const list = async (s) => Object.keys((await call('root', s, 'GET', '/autoupdate/list')).body.configs)
  const history = async (s) => (await call('root', s, 'GET', '/autoupdate/history')).body.history.map((h) => h.id)
  assert.deepStrictEqual([await list('panel'), await list('lms')], [['site'], ['course']])
  assert.deepStrictEqual([await history('panel'), await history('lms')], [['w1'], ['w2', 'w3']])
  const other = (await call('root', 'lms', 'GET', '/autoupdate/config/site')).body.config
  assert.deepStrictEqual([other.enabled, other.webhookSecret], [false, ''])
  assert.strictEqual((await call('root', 'lms', 'POST', '/autoupdate/config', { appName: 'site', enabled: false })).status, 409)
  assert.strictEqual((await call('root', 'lms', 'POST', '/autoupdate/trigger-now', { appName: 'site' })).status, 404)
  assert.strictEqual(readDb().projectAutoUpdates.site.serverId, 'panel')
  assert.strictEqual((await call('root', 'lms', 'POST', '/autoupdate/config', { appName: 'course', enabled: false })).status, 200)
})

process.exit(0)
