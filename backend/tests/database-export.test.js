import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { execFileSync } from 'child_process'

// Throwaway database, never the live data/db.json (services are imported after this is set)
const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-export-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TEST_DIR, 'db.json')
process.on('exit', () => fs.rmSync(TEST_DIR, { recursive: true, force: true }))

const { getHost } = await import('../services/host.service.js')
const { discoverDatabases, exportDatabase } = await import('../services/database.service.js')

// A project whose .env names databases of every engine; dump tools are faked except sqlite3
const project = path.join(TEST_DIR, 'shop')
const file = path.join(project, 'shop.sqlite')
fs.mkdirSync(project)
execFileSync('sqlite3', [file, "CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT); CREATE INDEX items_name ON items(name); INSERT INTO items (name) VALUES ('secret-row');"])
fs.writeFileSync(path.join(project, '.env'), [
  `DATABASE_URL=file:${file}`,
  'MYSQL_URL=mysql://u:pw@db.example.com:3306/shop_my',
  'PG_URL=postgresql://u:pw@db.example.com:5432/shop_pg',
  'MONGO_URL=mongodb://u:pw@db.example.com:27017/shop_mongo'
].join('\n'))

const real = getHost(null)
const dumps = []
const host = {
  id: 'export-test',
  label: 'test',
  isLocal: true,
  exists: (p) => real.exists(p),
  stat: (p) => real.stat(p),
  readFile: (p) => real.readFile(p),
  async exec(cmd, opts) {
    const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' })
    if (/for b in \/usr\/lib\/postgresql/.test(cmd)) return ok('16 /usr/bin/pg_dump\n17 /opt/pg17/pg_dump\n')
    if (/server_version_num/.test(cmd)) return ok('170002\n')
    if (/command -v (psql|mongodump)/.test(cmd)) return ok('ok\n')
    if (/pg_dump|mysqldump|mongodump/.test(cmd)) { dumps.push(cmd); return ok() }
    if (/sqlite3|@@ENV|^rm -f/.test(cmd)) return real.exec(cmd, opts)
    return { code: 1, stdout: '', stderr: 'not available' }
  },
  async run() { return { code: 1, stdout: '', stderr: 'not available' } }
}

const found = await discoverDatabases(host, { force: true, registered: [{ name: 'shop', path: project, projectPath: project }] })
const dbs = found.projects.find(p => p.path === project)?.databases || []
const idOf = (engine) => dbs.find(d => d.engine === engine).id

const sqliteDump = async (options) => {
  const dump = await exportDatabase(host, idOf('sqlite'), options)
  const sql = zlib.gunzipSync(fs.readFileSync(dump.localPath)).toString()
  await dump.cleanup()
  execFileSync('sqlite3', [path.join(TEST_DIR, `restore-${dump.fileName}.sqlite`)], { input: `.bail on\n${sql}` })
  return { sql, fileName: dump.fileName }
}

const full = await sqliteDump()
assert.ok(full.sql.includes('secret-row') && !full.fileName.includes('-schema'))
const bare = await sqliteDump({ schemaOnly: true })
assert.ok(/CREATE TABLE items/.test(bare.sql) && /CREATE INDEX items_name/.test(bare.sql))
assert.ok(!bare.sql.includes('secret-row') && bare.fileName.includes('-schema-'))
console.log('ok - SQLite exports restore, and only the export with data holds rows')

for (const [engine, flag] of [['mysql', '--no-data'], ['postgresql', '--schema-only']]) {
  dumps.length = 0
  await exportDatabase(host, idOf(engine))
  await exportDatabase(host, idOf(engine), { schemaOnly: true })
  assert.deepStrictEqual(dumps.map(c => c.includes(flag)), [false, true], `${engine} uses ${flag} only without data`)
}
assert.ok(dumps.every(c => c.includes('/opt/pg17/pg_dump')))
console.log('ok - MySQL and PostgreSQL leave rows out on request; newer hosted PostgreSQL gets a matching pg_dump')

await assert.rejects(exportDatabase(host, idOf('mongodb'), { schemaOnly: true }), e => e.status === 400)
assert.ok((await exportDatabase(host, idOf('mongodb'))).fileName.endsWith('.archive.gz'))
console.log('ok - MongoDB exports as an archive, with data only')
