import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Deploying an app onto a database other projects already use, and keeping that database when one of them is deleted.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-shared-db-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { discoverDatabases, shareDatabase } = await import('../services/database.service.js')
const { runDeployPipeline, validateDeployConfig } = await import('../services/deploy-pipeline.service.js')
const { deleteProject } = await import('../services/project-ops.service.js')
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const PROJECTS = [{ name: 'core', path: '/var/www/core' }, { name: 'billing', path: '/var/www/billing' }]
const registered = PROJECTS.map((p) => ({ ...p, status: 'active' }))
const ENVS = {
  '/var/www/core/.env': 'DATABASE_URL=postgresql+asyncpg://core_app:p%40ss-word1@localhost:5432/master?schema=public\n',
  '/var/www/billing/.env': 'DATABASE_URL=postgresql://core_app:p%40ss-word1@localhost:5432/master\n'
}
let n = 0
/** A fake server: PostgreSQL with `master` (used by both projects) and `orphan` (no app login). */
function server({ loginWorks = true, tables = [{ name: 't', rows: 1, bytes: 1 }], files = {} } = {}) {
  const scripts = []
  const answer = async (cmd) => {
    scripts.push(cmd)
    const out = (stdout = '', code = 0, stderr = '') => ({ code, stdout, stderr })
    if (cmd.includes('@@ENV')) return out(Object.entries(ENVS).map(([f, t]) => `@@ENV ${f}\n${t}`).join('\n'))
    if (/^'?ss\b|\bss' '-tlnH|ss -tlnH/.test(cmd)) return out('LISTEN 0 1 127.0.0.1:5432 0.0.0.0:*\n')
    if (cmd.includes('pg_database_size')) return out(JSON.stringify([{ name: 'master', bytes: 9 }, { name: 'orphan', bytes: 9 }]))
    if (cmd.includes('command -v runuser')) return out('ok\n')
    if (/psql/.test(cmd) && /SELECT 1(?! FROM)/.test(cmd)) return loginWorks ? out('1\n') : out('', 2, 'password authentication failed')
    if (cmd.includes('json_agg')) return out(JSON.stringify(tables))
    for (const [f, text] of Object.entries(files)) if (cmd.includes(f)) return out(text)
    if (cmd.includes('-type f -print')) return out('./index.html\n./package.json\n')
    if (cmd.includes('%{http_code}')) return out('200')
    return out('')
  }
  return {
    id: `shared-${++n}`, label: 'fake', isLocal: false, scripts,
    exists: async (p) => PROJECTS.some((x) => x.path === p) || p in ENVS, stat: async () => null, readFile: async (p) => ENVS[p] || '',
    exec: answer, run: (cmd, args = []) => answer([cmd, ...args].join(' '))
  }
}
const idOf = async (host, name) => {
  const r = await discoverDatabases(host, { force: true, registered })
  return [...r.projects.flatMap((p) => p.databases), ...r.unassigned].find((d) => d.database === name).id
}
const own = { user: 'orders_app', password: 'NewPassw0rd' }

await test('the login the current apps use is shared, and nothing is changed on the server', async () => {
  const host = server()
  const id = await idOf(host, 'master')
  const db = await shareDatabase(host, id, own)
  assert.deepStrictEqual([db.user, db.password, db.created, db.empty], ['core_app', 'p@ss-word1', false, false])
  assert.strictEqual(db.url, 'postgresql://core_app:p%40ss-word1@localhost:5432/master')
  assert.deepStrictEqual(db.usedBy.sort(), ['billing', 'core'])
  assert.ok(!host.scripts.some((s) => /(CREATE|ALTER) ROLE|GRANT/.test(s)))
})

await test('without a working app login the new app gets its own user', async () => {
  for (const [host, name] of [[server(), 'orphan'], [server({ loginWorks: false }), 'master']]) {
    const db = await shareDatabase(host, await idOf(host, name), own)
    assert.deepStrictEqual([db.user, db.password, db.created], ['orders_app', own.password, true])
    assert.ok(host.scripts.some((s) => /CREATE ROLE "orders_app"/.test(s)) && host.scripts.some((s) => /GRANT ALL ON DATABASE/.test(s)))
    assert.ok(!host.scripts.some((s) => /ROLE "core_app"/.test(s)), 'the current login keeps its password')
  }
})

await test('validateDeployConfig: an existing database needs a choice, and migrations are off by default', () => {
  const base = { appName: 'orders', domain: 'orders.example.com', source: { type: 'git', gitUrl: 'https://github.com/a/b.git' } }
  assert.throws(() => validateDeployConfig({ ...base, database: { mode: 'existing' } }, 'u1'), /Choose the existing database/)
  assert.throws(() => validateDeployConfig({ ...base, database: { mode: 'existing', connectionId: "x'; rm" } }, 'u1'), /Choose the existing database/)
  assert.deepStrictEqual(validateDeployConfig({ ...base, database: { mode: 'existing', connectionId: 'dbc_0123456789abcdef' } }, 'u1').database,
    { mode: 'existing', connectionId: 'dbc_0123456789abcdef', runMigrations: false })
})

await test('deploy: writes the shared connection to .env and records whether migrations may run', async () => {
  for (const runMigrations of [false, true]) {
    const host = server()
    const connectionId = await idOf(host, 'master')
    const cfg = validateDeployConfig({ appName: 'orders', domain: 'orders.example.com', ssl: false, source: { type: 'git', gitUrl: 'https://github.com/a/b.git' }, database: { mode: 'existing', connectionId, runMigrations }, overrides: { type: 'static' } }, 'u1')
    const events = []
    const r = await runDeployPipeline(cfg, (e) => events.push(e), { host })
    assert.ok(r.success, r.error)
    const envs = host.scripts.flatMap((s) => [...s.matchAll(/echo '?([A-Za-z0-9+/=]{40,})'? \| base64 -d > \S*\.env/g)].map((m) => Buffer.from(m[1], 'base64').toString()))
    assert.ok(envs.some((t) => /^DB_NAME=master$/m.test(t) && /^DB_USER=core_app$/m.test(t) && t.includes('core_app:p%40ss-word1@localhost:5432/master')), envs.join('\n---\n'))
    assert.strictEqual(host.scripts.some((s) => /^touch .*\.autodeploy-no-migrations/m.test(s)), !runMigrations)
    assert.ok(!host.scripts.some((s) => /createdb|(CREATE|ALTER) ROLE/.test(s)))
    assert.ok(events.at(-1).summary.database.shared)
    assert.ok(!events.filter((e) => e.kind === 'log').some((e) => e.text.includes('p@ss-word1')), 'the password is not logged')
  }
})

await test('deleting a project keeps a database other projects use', async () => {
  const drops = (host) => host.scripts.some((s) => /dropdb|DROP DATABASE/.test(s))
  const shared = server()
  const r = await deleteProject(shared, { appName: 'core', projectPath: '/var/www/core', dbName: 'master', registered })
  assert.match(r.message, /master was kept because billing also uses it/)
  assert.ok(!drops(shared))
  const alone = server()
  await deleteProject(alone, { appName: 'core', projectPath: '/var/www/core', dbName: 'orphan', registered })
  assert.ok(drops(alone))
  const unknown = server()
  const exec = unknown.exec
  unknown.exec = async (cmd) => { if (cmd.includes('@@ENV')) throw new Error('timeout'); return exec(cmd) }
  assert.match((await deleteProject(unknown, { appName: 'core', projectPath: '/var/www/core', dbName: 'master', registered })).message, /could not check/)
  assert.ok(!drops(unknown))
})

process.exit(0)
