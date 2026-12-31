import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'

// Members only see and reach the servers and projects shared with them. Throwaway database.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-team-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.env.AUTODEPLOY_INTEGRATIONS_PATH = path.join(TMP, 'integrations.json') // never the live settings: invites send email
process.env.AUTODEPLOY_DNS_PROVIDERS_PATH = path.join(TMP, 'dns.json')
fs.writeFileSync(process.env.AUTODEPLOY_DNS_PROVIDERS_PATH, JSON.stringify({ 'org-t': { provider: 'hostinger', token: 'DNSSECRET-1234', zones: ['shop.com'], hidden: [], zonesAt: new Date().toISOString() } }))
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { readDb, writeDb } = await import('../services/db.service.js')
const { signSessionToken, authenticateToken } = await import('../middleware/auth.middleware.js')
const { requireTenant } = await import('../middleware/tenant.middleware.js')
const { requireStudioAccess, requireDeployAccess } = await import('../middleware/studioAccess.middleware.js')
const { isProjectDir, isPlatformHost, shareableServers } = await import('../services/project-access.service.js')
const routes = async (n) => (await import(`../routes/${n}.routes.js`)).default
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const db = readDb()
const addUser = (id) => { db.users[id] = { id, email: `${id}@example.com`, fullName: id, status: 'active', isVerified: true, organizationId: 'org-t' } }
for (const id of ['boss', 'dev', 'out', 'adm', 'adm2']) addUser(id)
db.subscriptions = { ...db.subscriptions, 'org-t': { id: 'sub-t', organizationId: 'org-t', planId: 'BUSINESS', status: 'active' } } // room for the invites
db.organizations['org-t'] = { id: 'org-t', name: 'T', ownerId: 'boss', status: 'active' }
db.organizationMembers.push({ id: 'm1', organizationId: 'org-t', userId: 'boss', role: 'OWNER' }, { id: 'm2', organizationId: 'org-t', userId: 'dev', role: 'DEVELOPER' },
  { id: 'm3', organizationId: 'org-t', userId: 'adm', role: 'ADMIN' }, { id: 'm4', organizationId: 'org-t', userId: 'adm2', role: 'ADMIN' })
for (const [id, ip] of [['srv-a', '192.0.2.1'], ['srv-b', '192.0.2.2'], ['srv-c', '192.0.2.3']]) {
  db.servers[id] = { id, name: id, organizationId: 'org-t', ipAddress: ip, port: 22, username: 'root', password: 'TOPSECRET', sshKey: 'TOPSECRET' }
}
db.servers['srv-other'] = { id: 'srv-other', name: 'other', organizationId: 'org-x', ipAddress: '192.0.2.9' }
writeDb(db)

const app = express()
app.use(express.json())
app.use('/api/auth', await routes('auth'))
app.use('/api/agent', await routes('agent'))
app.use('/api/team', await routes('team'))
app.use('/api/projects', await routes('projects'))
// The real authorization, with a stand-in for the studio routes that would open SSH
app.use('/api/studio', authenticateToken, requireTenant, requireStudioAccess, (req, res) => res.json({ level: req.studioAccess.level, serverId: req.tenant.serverId }))
app.use('/api/deploy', authenticateToken, requireTenant, requireDeployAccess, await routes('deploy'))
const web = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
const tokens = Object.fromEntries(['boss', 'dev', 'adm'].map((id) => [id, signSessionToken(readDb().users[id], { organizationId: 'org-t', req: { headers: {}, ip: '127.0.0.1' } })]))
const call = async (who, method, url, { body, server } = {}) => {
  const res = await fetch(`http://127.0.0.1:${web.address().port}/api${url}`, {
    method, headers: { Authorization: `Bearer ${tokens[who]}`, 'Content-Type': 'application/json', ...(server ? { 'X-Server-Id': server } : {}) }, body: body && JSON.stringify(body)
  })
  const text = await res.text()
  return { status: res.status, text, body: JSON.parse(text), missing: res.headers.get('X-Server-Missing') }
}
const seen = async (who) => (await call(who, 'GET', '/agent/servers')).body.servers.map((s) => s.id).sort()
const share = (serverId, role) => call('boss', 'PUT', `/team/members/dev/servers/${serverId}`, { body: { role } })
const APP = '/var/www/shop'

await test('a new member sees no servers; the owner sees all of them', async () => {
  assert.deepStrictEqual(await seen('dev'), [])
  assert.deepStrictEqual(await seen('boss'), ['srv-a', 'srv-b', 'srv-c'])
  const r = await call('dev', 'GET', '/studio/projects')
  assert.strictEqual(r.status, 403)
  assert.match(r.body.error, /shared with you yet/)
})

await test('an admin reaches only the servers given to them', async () => {
  const give = (who, serverId, role = 'manager', to = 'adm') => call(who, 'PUT', `/team/members/${to}/servers/${serverId}`, { body: { role } })
  const act = (url, server, body = { projectPath: '/var/www/shop' }) => call('adm', 'POST', url, { server, body })
  assert.deepStrictEqual(await seen('adm'), [], 'nothing until a server is given')
  assert.strictEqual((await call('adm', 'POST', '/studio/terminal/exec', { body: {} })).status, 403)
  assert.strictEqual((await give('adm', 'srv-a')).status, 404, 'an admin cannot give themselves a server')
  assert.strictEqual((await give('boss', 'srv-b', 'viewer')).status, 400)
  assert.strictEqual((await give('boss', 'srv-b')).status, 200)
  assert.deepStrictEqual(await seen('adm'), ['srv-b'])
  assert.deepStrictEqual((await call('adm', 'GET', '/auth/me')).body.servers.map((s) => s.id), ['srv-b'])
  for (const url of ['/studio/terminal/exec', '/studio/databases', '/studio/env/get', '/studio/email/accounts/create']) {
    const ok = await act(url, 'srv-b')
    assert.deepStrictEqual([ok.status, ok.body.level], [200, 'owner'], url)
    const other = await act(url, 'srv-a')
    assert.ok(other.status >= 403 && other.body.level === undefined, `${url} on another server: ${other.status}`)
  }
  assert.strictEqual((await act('/deploy/deploy', 'srv-a', {})).status, 404)
  // Other servers stay out of reach through the team, removal and DNS too
  assert.strictEqual((await call('adm', 'DELETE', '/agent/servers/srv-a')).status, 404)
  assert.ok(readDb().servers['srv-a'])
  assert.strictEqual((await give('adm', 'srv-a', 'manager', 'dev')).status, 404)
  assert.strictEqual((await give('adm', 'srv-b', null, 'adm')).status, 403)
  const team = (await call('adm', 'GET', '/team/members')).body
  assert.deepStrictEqual(team.servers.map((s) => s.id), ['srv-b'])
  assert.deepStrictEqual((await call('adm', 'GET', '/team/members/dev/access')).body.servers.map((s) => s.id), ['srv-b'])
  assert.strictEqual((await call('adm', 'POST', '/team/invite', { body: { email: 'x@example.com', role: 'DEVELOPER', serverIds: ['srv-a'] } })).status, 400)
  assert.strictEqual((await call('adm', 'POST', '/deploy/dns/disconnect', { body: {} })).status, 403)
  const logs = (await call('adm', 'GET', '/team/audit-logs')).body.logs
  assert.ok(logs.every((l) => l.userId === 'adm' || l.resourceId === 'srv-b'), 'no activity of other servers')
  // The owner is not limited, and taking the server away ends it
  assert.deepStrictEqual(await seen('boss'), ['srv-a', 'srv-b', 'srv-c'])
  await give('boss', 'srv-b', null)
  assert.deepStrictEqual(await seen('adm'), [])
})

await test('sessions never carry server credentials, and only visible servers', async () => {
  const dev = await call('dev', 'GET', '/auth/me')
  const boss = await call('boss', 'GET', '/auth/me')
  assert.strictEqual(dev.status, 200, dev.text)
  assert.deepStrictEqual(dev.body.servers, [])
  assert.strictEqual(boss.body.servers.length, 3)
  assert.ok(!boss.text.includes('TOPSECRET'))
})

await test('shared members see domains and branches, but cannot change DNS or deploy', async () => {
  assert.strictEqual((await call('dev', 'GET', '/deploy/dns')).status, 403, 'nothing is shared yet')
  await share('srv-b', 'viewer')
  const r = await call('dev', 'GET', '/deploy/dns?saved=1')
  assert.deepStrictEqual([r.status, r.body.connection.zones, r.body.connection.canManage], [200, ['shop.com'], false])
  assert.ok(!/DNSSECRET|1234/.test(r.text))
  const boss = await call('boss', 'GET', '/deploy/dns')
  assert.ok(boss.body.connection.canManage && !boss.text.includes('DNSSECRET'))
  assert.match((await call('dev', 'POST', '/deploy/git-branches', { body: { gitUrl: 'nope' } })).body.error, /Enter an https/, 'reaches the branch lookup')
  assert.notStrictEqual((await call('dev', 'POST', '/deploy/dns/check', { body: { domain: 'bad' } })).status, 403)
  for (const url of ['connect', 'disconnect', 'refresh', 'point']) assert.strictEqual((await call('dev', 'POST', `/deploy/dns/${url}`, { body: { domain: 'a.shop.com' } })).status, 403, url)
  assert.strictEqual((await call('dev', 'POST', '/deploy/deploy', { body: {} })).status, 403)
  assert.ok(fs.readFileSync(process.env.AUTODEPLOY_DNS_PROVIDERS_PATH, 'utf8').includes('DNSSECRET'))
  await share('srv-b', null)
})

await test('a whole-server share opens that server only, at the given level', async () => {
  assert.strictEqual((await share('srv-b', 'viewer')).status, 200)
  assert.deepStrictEqual(await seen('dev'), ['srv-b'])
  const act = (url, server = 'srv-b', projectPath = APP) => call('dev', 'POST', url, { server, body: { projectPath } })
  assert.strictEqual((await act('/studio/git/status')).status, 200)
  assert.strictEqual((await act('/studio/env/get')).status, 403, 'viewers cannot read .env')
  await share('srv-b', 'manager')
  assert.strictEqual((await act('/studio/env/get')).body.level, 'manager')
  for (const dir of ['/', '/etc', '/root/.ssh', '/home/u/.ssh', '/opt/autodeploy-supabase/apps/x']) assert.strictEqual((await act('/studio/files/tree', 'srv-b', dir)).status, 403, dir)
  assert.strictEqual((await call('dev', 'POST', '/studio/pm2/control', { server: 'srv-b', body: { appName: 'any-app' } })).status, 200)
  for (const url of ['/studio/databases', '/studio/terminal/exec']) assert.strictEqual((await act(url)).status, 403, url)
  const hidden = await act('/studio/git/status', 'srv-a')
  assert.ok(hidden.status === 404 && hidden.missing === '1', 'a server not shared looks like a removed one')
  assert.strictEqual((await call('dev', 'GET', '/studio/projects')).body.serverId, 'srv-b', 'the default server is a visible one')
})

await test('a project share shows its server with that project only', async () => {
  const r = await call('boss', 'POST', '/projects/shares', { server: 'srv-c', body: { projectPath: APP, projectName: 'shop', appNames: ['shop'], userId: 'dev', role: 'manager' } })
  assert.strictEqual(r.status, 200, r.text)
  assert.deepStrictEqual(await seen('dev'), ['srv-b', 'srv-c'])
  const on = (projectPath) => call('dev', 'POST', '/studio/env/get', { server: 'srv-c', body: { projectPath } })
  assert.strictEqual((await on(APP)).status, 200)
  assert.strictEqual((await on('/var/www/other')).status, 403)
  await share('srv-c', 'viewer')
  assert.strictEqual((await on(APP)).status, 200, 'the higher project level is kept')
  assert.strictEqual((await on('/var/www/other')).status, 403)
  await share('srv-c', null)
  const list = (await call('boss', 'GET', '/team/members')).body.members.find((m) => m.userId === 'dev')
  assert.deepStrictEqual(list.access, { fullAccess: false, servers: ['srv-b'], projects: ['shop'] })
})

await test('only owners and admins manage access and servers', async () => {
  for (const [method, url, body] of [['GET', '/team/members/dev/access'], ['PUT', '/team/members/dev/servers/srv-a', { role: 'manager' }], ['DELETE', '/agent/servers/srv-b'], ['POST', '/agent/servers', { ipAddress: '192.0.2.50' }]]) {
    assert.strictEqual((await call('dev', method, url, { body })).status, 403, url)
  }
  assert.ok(readDb().servers['srv-b'])
  assert.strictEqual((await call('dev', 'GET', '/team/members')).body.members[0].access, undefined)
  assert.strictEqual((await share('srv-other', 'viewer')).status, 404)
  assert.strictEqual((await share('srv-a', 'owner')).status, 400)
  assert.strictEqual((await call('boss', 'PUT', '/team/members/out/servers/srv-a', { body: { role: 'viewer' } })).status, 404)
  assert.strictEqual((await call('boss', 'PUT', '/team/members/boss/servers/srv-a', { body: { role: 'viewer' } })).status, 400)
})

const roleOf = (id) => readDb().organizationMembers.find((m) => m.organizationId === 'org-t' && m.userId === id)?.role
const setRole = (who, id, role) => call(who, 'PUT', `/team/members/${id}/role`, { body: { role } })

await test('only the owner changes roles, and admins have no way around it', async () => {
  for (const who of ['adm', 'dev']) assert.strictEqual((await setRole(who, 'dev', 'ADMIN')).status, 403, who)
  assert.strictEqual((await setRole('adm', 'adm', 'OWNER')).status, 403)
  const invite = (who, email, role) => call(who, 'POST', '/team/invite', { body: { email, role } })
  assert.strictEqual((await invite('adm', 'new@example.com', 'ADMIN')).status, 403)
  assert.strictEqual((await invite('adm', 'Dev@example.com', 'VIEWER')).status, 409, 'inviting again does not change the role')
  for (const id of ['adm2', 'boss']) assert.strictEqual((await call('adm', 'DELETE', `/team/members/${id}`)).status, 403, id)
  assert.deepStrictEqual(['boss', 'adm', 'adm2', 'dev'].map(roleOf), ['OWNER', 'ADMIN', 'ADMIN', 'DEVELOPER'])
  assert.strictEqual((await call('adm', 'GET', '/team/members')).body.canChangeRoles, false)

  assert.strictEqual((await setRole('boss', 'dev', 'VIEWER')).status, 200)
  assert.strictEqual(roleOf('dev'), 'VIEWER')
  assert.strictEqual((await setRole('boss', 'dev', 'KING')).status, 400)
  assert.strictEqual((await setRole('boss', 'boss', 'ADMIN')).status, 400, 'an organization always has an owner')
  assert.strictEqual((await setRole('boss', 'adm', 'OWNER')).status, 200)
  assert.deepStrictEqual([roleOf('adm'), roleOf('boss'), readDb().organizations['org-t'].ownerId], ['OWNER', 'ADMIN', 'adm'])
  assert.strictEqual((await setRole('boss', 'dev', 'ADMIN')).status, 403, 'the previous owner is an admin now')
  assert.deepStrictEqual(await seen('boss'), ['srv-a', 'srv-b', 'srv-c'], 'and keeps their servers')
  assert.strictEqual((await setRole('adm', 'boss', 'OWNER')).status, 200)
})

await test('access ends when it is taken away or the member is removed', async () => {
  await share('srv-b', null)
  assert.deepStrictEqual(await seen('dev'), ['srv-c'])
  await share('srv-a', 'manager')
  await call('boss', 'DELETE', '/team/members/dev')
  assert.deepStrictEqual([...readDb().serverShares, ...(readDb().projectShares || [])].filter((s) => s.userId === 'dev'), [])
})

await test('an invite can give several whole servers at once', async () => {
  const invite = (email, role, serverIds) => call('boss', 'POST', '/team/invite', { body: { email, role, serverIds } })
  const sharesOf = (r) => readDb().serverShares.filter((s) => s.userId === r.body.member.userId).map((s) => `${s.serverId}:${s.role}`).sort()
  const users = Object.keys(readDb().users).length
  assert.strictEqual((await invite('bad@example.com', 'DEVELOPER', ['srv-a', 'srv-other'])).status, 400)
  assert.strictEqual(Object.keys(readDb().users).length, users, 'a bad server choice creates no account')
  const d = await invite('d2@example.com', 'DEVELOPER', ['srv-a', 'srv-c', 'srv-a'])
  assert.strictEqual(d.status, 200, d.text)
  assert.deepStrictEqual(sharesOf(d), ['srv-a:manager', 'srv-c:manager'])
  assert.deepStrictEqual(sharesOf(await invite('v2@example.com', 'VIEWER', ['srv-b'])), ['srv-b:viewer'])
  assert.deepStrictEqual(sharesOf(await invite('a2@example.com', 'ADMIN', ['srv-b'])), ['srv-b:manager'])
  assert.deepStrictEqual((await call('boss', 'GET', '/team/members')).body.servers.map((s) => s.id), ['srv-a', 'srv-b', 'srv-c'])
})

await test('platform organization servers can be shared, except the panel\'s own machine', () => {
  const server = (ipAddress, organizationId = 'org-default') => ({ id: 'x', organizationId, ipAddress })
  assert.strictEqual(isPlatformHost(server('192.0.2.7')), false)
  for (const s of [null, server('127.0.0.1'), server(''), server('panel.example.com'), server('192.0.2.7', null)]) assert.strictEqual(isPlatformHost(s), true, JSON.stringify(s))
  const d = readDb()
  d.servers['srv-p'] = { ...server('192.0.2.7'), id: 'srv-p' }
  d.servers['srv-panel'] = { ...server('127.0.0.1'), id: 'srv-panel' }
  writeDb(d)
  const ids = shareableServers('org-default').map((s) => s.id)
  assert.ok(ids.includes('srv-p') && !ids.includes('srv-panel'), ids.join())
})

await test('project folders are told apart from system folders', () => {
  for (const d of ['/var/www/a', '/var/www/a/b', '/home/u/htdocs/x.com', '/root/app', '/opt/app', '/srv/app']) assert.ok(isProjectDir(d), d)
  for (const d of ['/', '/var/www', '/var/www/html', '/home/u', '/root', '/etc/nginx', '/var/lib/mysql', '/root/.pm2']) assert.ok(!isProjectDir(d), d)
})

web.close()
process.exit(0)
