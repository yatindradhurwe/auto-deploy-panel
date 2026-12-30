import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Databases without a project are only "unused" when nothing connects to them or names them.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-unused-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { getHost } = await import('../services/host.service.js')
const { databaseUsage, discoverDatabases, dropDatabase, mentionsDatabase } = await import('../services/database.service.js')
const { listAllSupabaseAndDatabases } = await import('../services/supabase-management.service.js')
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const write = (f, text) => { const p = path.join(TMP, 'apps', f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }
write('micro/services/deep/.env', 'DATABASE_URL=postgresql://core_app:pw@127.0.0.1:5432/core?schema=public\n')
write('legacy/server.js', "mongoose.connect(process.env.X || 'mongodb://localhost:27017/hardcoded')\n")
write('wp/wp-config.php', "<?php define('DB_NAME', 'blog');\n")
write('old/.env.example', 'DATABASE_URL=postgresql://u:p@localhost/leftover\n')
write('old/node_modules/x/.env', 'DB_NAME=leftover\n')
write('shop/.env', 'DB_NAME=leftover_two\n')

const names = ['core', 'hardcoded', 'blog', 'connected', 'leftover']
const real = getHost(null)
const state = { live: ['connected'], scanFails: false, executed: [] }
const answer = async (cmd, opts) => {
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })
  if (cmd.includes('@@done')) {
    if (state.scanFails) return { code: 9, stdout: '', stderr: '' }
    return real.exec(cmd.replace('[ "$(id -u)" = 0 ] || exit 8', ':').replace(/for d in [^;]*;/, `for d in ${TMP}/apps;`), opts)
  }
  if (/\bss\b/.test(cmd)) return ok('LISTEN 0 1 127.0.0.1:5432 0.0.0.0:*\n')
  if (/pg_stat_activity WHERE datname IS NOT NULL/.test(cmd)) return ok(JSON.stringify(state.live.map((name) => ({ name, usr: 'app_user' }))))
  if (/pg_database_size/.test(cmd)) return ok(JSON.stringify(names.map((name) => ({ name, bytes: 1 }))))
  if (/DROP DATABASE|pg_dump/.test(cmd)) { state.executed.push(cmd); return ok('ok') }
  return { code: 1, stdout: '', stderr: 'not available' }
}
const host = {
  id: 'unused-test', label: 'test', isLocal: true,
  exists: async () => false, stat: async () => null, readFile: async () => '',
  exec: answer, run: (cmd, args = [], opts) => answer([cmd, ...args].join(' '), opts)
}
const byName = async () => Object.fromEntries((await listAllSupabaseAndDatabases(host, { force: true })).databases.map((d) => [d.database, d]))

await test('names are matched as whole values, not as parts of words', () => {
  for (const l of ['DB_NAME=crm', "'database' => 'crm',", 'x://u:p@h/crm?a=1', 'DB_NAME="crm"', '"url": "mysql://h/crm"', 'mysql -D crm']) assert.ok(mentionsDatabase(l, 'crm'), l)
  for (const l of ['DB_NAME=estate_crm', 'DB_NAME=crm_v2', 'x://crm:p@h/other', 'DB_NAME=crm-old']) assert.ok(!mentionsDatabase(l, 'crm'), l)
})

await test('only databases nothing uses are unused', async () => {
  const dbs = await byName()
  assert.deepStrictEqual(Object.fromEntries(Object.entries(dbs).map(([k, d]) => [k, d.usage.status])), { core: 'used', hardcoded: 'used', blog: 'used', connected: 'used', leftover: 'unused' })
  assert.match(dbs.core.usage.reason, /micro\/services\/deep\/\.env$/)
  assert.match(dbs.connected.usage.reason, /app_user is connected/)
  assert.ok(!JSON.stringify(dbs).includes('core_app:pw'), 'config lines never leave the backend')
})

await test('a scan that cannot finish never reports "unused"', async () => {
  state.scanFails = true
  assert.strictEqual((await byName()).leftover.usage.status, 'unknown')
  state.scanFails = false
})

await test('deleting an unused database checks again first', async () => {
  const { leftover } = await byName()
  state.live.push('leftover') // an app connected after the list was shown
  await assert.rejects(dropDatabase(host, leftover.id, { confirm: 'leftover', onlyIfUnused: true }), /may be in use: app_user is connected/)
  assert.ok(!state.executed.length, 'nothing was dumped or dropped')
  state.live.pop()
  await discoverDatabases(host, { force: true })
  assert.strictEqual((await databaseUsage(host)).get(leftover.id).status, 'unused')
  await assert.rejects(dropDatabase(host, leftover.id, { confirm: 'wrong', onlyIfUnused: true }), /Type the database name/)
})

process.exit(0)
