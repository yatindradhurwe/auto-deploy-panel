import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'

// The Servers page shows the apps that are really up. Throwaway database, fake server output.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-live-apps-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { readDb, writeDb } = await import('../services/db.service.js')
const { discoverProjects, projectStatus } = await import('../services/project-discovery.service.js')
const { withVisibleApps } = await import('../routes/studio.routes.js')
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const proc = (name, pid, cwd, status = 'online') => ({ name, pid, pm2_env: { status, pm_cwd: cwd } })
const site = (domain, ...lines) => [`@@FILE /etc/nginx/sites-enabled/${domain}`, `server_name ${domain};`, ...lines]
const OUTPUT = [
  '##PM2', JSON.stringify([
    proc('shop-api', 100, '/var/www/shop/api'), proc('shop-web', 200, '/var/www/shop/web'),
    proc('ghost', undefined, '/var/www/ghost'), proc('removed', 300, '/var/www/removed'), proc('broken', 400, '/var/www/broken')
  ]),
  '##NGINX',
  ...site('shop.test', 'proxy_pass http://127.0.0.1:5100;'), ...site('static.test', 'root /var/www/static/dist;'),
  ...site('down.test', 'root /var/www/down/dist;'), ...site('broken.test', 'proxy_pass http://127.0.0.1:5400;'),
  '##META', '@@DIR /var/www/shop', 'envPORT=9999', '@@DIR /var/www/static', 'pkg=1', '@@DIR /var/www/down', '@@DIR /var/www/ghost', '@@DIR /var/www/broken', 'envPORT=5400',
  '##PROC', ' 100 1', ' 200 1', ' 201 200', ' 300 1', ' 400 1',
  '##LISTEN', 'LISTEN 0 511 127.0.0.1:8000 0.0.0.0:* users:(("node",pid=100,fd=3))', 'LISTEN 0 511 *:5100 *:* users:(("next-server",pid=201,fd=3))',
  '##WEB', 'shop.test 307', 'static.test 200', 'down.test 500', 'broken.test 502'
].join('\n')
const projects = await discoverProjects({ exec: async () => ({ code: 0, stdout: OUTPUT, stderr: '' }) }, [])
const byName = Object.fromEntries(projects.map((p) => [p.name, p]))

await test('an app with several processes is one app, with its real port and domain', () => {
  assert.strictEqual(byName.shop.pm2Processes.length, 2)
  assert.deepStrictEqual([byName.shop.status, byName.shop.port, byName.shop.domain], ['active', '5100', 'shop.test'])
})

await test('only what is really up is live', () => {
  assert.deepStrictEqual(Object.fromEntries(projects.map((p) => [p.name, p.status])), { shop: 'active', static: 'active', down: 'idle', ghost: 'stopped', broken: 'stopped' })
  assert.strictEqual(byName.static.type, 'Static Website')
  assert.strictEqual(projectStatus({ hasProcess: false, served: true, code: undefined }), 'active', 'without curl a served folder counts')
  assert.strictEqual(projectStatus({ hasProcess: true, running: true, code: 0 }), 'active', 'a slow site does not stop a running app')
})

await test('members see only the apps shared with them', () => {
  const db = readDb()
  db.projectShares = [{ id: 's1', organizationId: 'org-c', serverId: 'c1', userId: 'dev', projectPath: '/var/www/shop', role: 'viewer' }]
  writeDb(db)
  const server = { id: 'c1', organizationId: 'org-c', ipAddress: '192.0.2.6' }
  const as = (id, memberRole, target = server) => withVisibleApps({ user: { id }, tenant: { organizationId: 'org-c', memberRole, server: null } }, target, { status: 'online', projects })
  const dev = as('dev', 'DEVELOPER')
  assert.deepStrictEqual([dev.activeApps, dev.totalApps, dev.apps.map((a) => a.name)], [1, 1, ['shop']])
  assert.ok(!('projects' in dev))
  const owner = as('own', 'OWNER')
  assert.deepStrictEqual([owner.activeApps, owner.totalApps], [2, 5])
  assert.deepStrictEqual(as('own', 'OWNER', { id: 'panel', organizationId: 'org-default', ipAddress: '127.0.0.1' }).apps, [], 'app names on the panel host stay private')
  assert.strictEqual(withVisibleApps({ user: { id: 'own' }, tenant: {} }, server, { status: 'offline', projects: null }).activeApps, null)
})
process.exit(0)
