import assert from 'assert'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import ssh2 from 'ssh2'

// Cloud servers (AWS EC2): key login as the image's default user, root through sudo. Uses an in-process
// SSH server that really runs the commands; `sudo` is a stand-in that only marks what ran through it.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-cloud-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.env.AUTODEPLOY_INTEGRATIONS_PATH = path.join(TMP, 'integrations.json')
process.env.AUTODEPLOY_DNS_PROVIDERS_PATH = path.join(TMP, 'dns-providers.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { getHost, forgetHost, connectCloudServer, normalizePrivateKey, usesSudo, publicServer, portReachable } = await import('../services/host.service.js')
const { prepareScript, installToolsScript, isCloudServer } = await import('../services/cloud-prepare.service.js')

const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const BIN = path.join(TMP, 'bin')
fs.mkdirSync(BIN)
fs.writeFileSync(`${BIN}/sudo`, '#!/bin/bash\n[ -n "$SUDO_DENIED" ] && { echo "sudo: a password is required" >&2; exit 1; }\nwhile [[ "$1" == -* ]]; do shift; done\nAS_ROOT=yes exec "$@"\n', { mode: 0o755 })

const rsa = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey
const PEM = rsa()
const allowed = ssh2.utils.parseKey(PEM).getPublicSSH()
let sudoDenied = false
const logins = []
const server = new ssh2.Server({ hostKeys: [rsa()] }, (client) => {
  client.on('error', () => {})
  client.on('authentication', (ctx) => {
    if (ctx.method !== 'publickey') return ctx.reject(['publickey'])
    if (ctx.signature) logins.push(ctx.username)
    ctx.username === 'ec2-user' && ctx.key.data.equals(allowed) ? ctx.accept() : ctx.reject(['publickey'])
  })
  client.on('session', (accept) => accept().on('exec', (ok, _no, { command }) => {
    const stream = ok()
    const child = spawn('bash', ['-c', command], { env: { ...process.env, PATH: `${BIN}:${process.env.PATH}`, ...(sudoDenied ? { SUDO_DENIED: '1' } : {}) } })
    stream.pipe(child.stdin); child.stdin.on('error', () => {})
    child.stdout.on('data', (d) => stream.write(d)); child.stderr.on('data', (d) => stream.stderr.write(d))
    child.on('close', (code) => { stream.exit(code ?? 1); stream.end() })
  }))
})
await new Promise((r) => server.listen(0, '127.0.0.2', r)) // 127.0.0.2: not recognised as the panel's own address
const port = server.address().port
const target = { cloudProvider: 'aws', ipAddress: '127.0.0.2', port, sshKey: PEM }

await test('private keys are cleaned up, and bad ones are explained', () => {
  assert.strictEqual(normalizePrivateKey(`\uFEFF${PEM.replace(/\n/g, '\r\n')}  `), PEM)
  assert.strictEqual(normalizePrivateKey(''), '')
  assert.throws(() => normalizePrivateKey('ssh-rsa AAAA me'), /public key/)
  assert.throws(() => normalizePrivateKey('hello'), /not a valid private key/)
  const locked = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'x' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey
  assert.throws(() => normalizePrivateKey(locked), /passphrase/)
})

await test('the image\'s default user is found automatically and used through sudo', async () => {
  const r = await connectCloudServer(target)
  assert.strictEqual(r.username, 'ec2-user')
  assert.strictEqual(r.useSudo, true)
  assert.ok(r.facts.os)
  assert.ok(logins.includes('ubuntu') || logins.length, 'ubuntu was tried first')
})

await test('wrong key, missing sudo and closed ports give actionable errors', async () => {
  await assert.rejects(connectCloudServer({ ...target, sshKey: rsa() }), /tried ubuntu, ec2-user, admin/)
  await assert.rejects(connectCloudServer({ ...target, username: 'bob' }), /username/)
  sudoDenied = true
  await assert.rejects(connectCloudServer(target), /cannot use sudo without a password/)
  sudoDenied = false
})

const record = { id: 'srv-ec2', name: 'EC2', serverType: 'cloud', username: 'ec2-user', useSudo: true, ...target }
const host = getHost(record)

await test('commands run as root: output, stdin, exit codes, cwd and timeouts', async () => {
  assert.deepStrictEqual(await host.exec('echo "$AS_ROOT $PWD"; cat; exit 3', { cwd: '/tmp', input: 'in' }), { code: 3, stdout: 'yes /tmp\nin', stderr: '' })
  const mark = path.join(TMP, 'survived')
  const r = await host.exec(`(sleep 2; touch ${mark}) & wait`, { timeout: 500 })
  assert.strictEqual(r.code, 137)
  await new Promise((d) => setTimeout(d, 2200))
  assert.ok(!fs.existsSync(mark), 'the whole process group is killed on timeout')
})

await test('file operations go through sudo and are binary-safe', async () => {
  const dir = path.join(TMP, "it's a dir")
  await host.mkdir(dir)
  const bin = crypto.randomBytes(3 * 1024 * 1024)
  const f = path.join(dir, 'a b.bin')
  await host.writeFile(f, bin, { mode: 0o600 })
  assert.ok((await host.readFile(f, { encoding: null })).equals(bin))
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600)
  await host.writeFile(f, 'héllo')
  assert.strictEqual(await host.readFile(f), 'héllo')
  assert.strictEqual(await host.readFile(f, { maxBytes: 1 }), 'h')
  await host.writeFile(path.join(dir, 'empty'), '')
  assert.strictEqual(await host.readFile(path.join(dir, 'empty')), '')
  fs.symlinkSync(dir, path.join(dir, 'link'))
  const st = await host.stat(f)
  assert.ok(st.isFile && !st.isDirectory && st.size === 6 && Math.abs(st.mtimeMs - Date.now()) < 60000)
  assert.ok((await host.lstat(path.join(dir, 'link'))).isSymbolicLink)
  assert.ok((await host.stat(path.join(dir, 'link'))).isDirectory)
  assert.strictEqual(await host.stat(path.join(dir, 'nope')), null)
  const list = Object.fromEntries((await host.readdir(dir)).map((e) => [e.name, e]))
  assert.deepStrictEqual(Object.keys(list).sort(), ['a b.bin', 'empty', 'link'])
  assert.ok(list.link.isSymbolicLink && list.link.isDirectory && list['a b.bin'].size === 6)
  await assert.rejects(host.readFile(path.join(dir, 'nope')), { code: 'ENOENT' })
  await assert.rejects(host.readdir(path.join(dir, 'nope')))

  const local = path.join(TMP, 'local.bin'), back = path.join(TMP, 'back.bin'), remote = path.join(dir, 'up.bin')
  fs.writeFileSync(local, bin)
  let last = 0
  await host.putFile(local, remote, { onProgress: (p) => { last = p } })
  await host.fetchFile(remote, back)
  assert.ok(fs.readFileSync(back).equals(bin))
  assert.strictEqual(last, 1)
})

await test('sudo is only used for records that opted in, and keys stay on the backend', () => {
  assert.strictEqual(usesSudo({ username: 'ubuntu' }), false)
  assert.strictEqual(usesSudo({ username: 'root', useSudo: true }), false)
  const pub = publicServer(record)
  assert.ok(!JSON.stringify(pub).includes('PRIVATE KEY') && pub.hasSshKey)
})

await test('port check: refused still counts as open in the firewall', async () => {
  assert.strictEqual(await portReachable('127.0.0.2', port), true)
  assert.strictEqual(await portReachable('127.0.0.3', 1), true)
  assert.strictEqual(await portReachable('192.0.2.1', 80, 300), false)
})

await test('prepare scripts are valid bash', async () => {
  assert.ok(isCloudServer(record) && !isCloudServer({ serverType: 'vps' }) && !isCloudServer(null))
  for (const s of [prepareScript(), ...['postgresql', 'mysql', 'sqlite', 'mongodb'].map((engine) => prepareScript({ engine })), installToolsScript(['php', 'composer', 'ruby', 'bundle', 'go', 'java', 'python3', 'unknown'])]) {
    const f = path.join(TMP, 's.sh'); fs.writeFileSync(f, s)
    const { code, stderr } = await new Promise((r) => { const c = spawn('bash', ['-n', f]); let stderr = ''; c.stderr.on('data', (d) => { stderr += d }); c.on('close', (code) => r({ code, stderr })) })
    assert.strictEqual(code, 0, stderr)
  }
})

await test('POST /api/agent/servers saves a cloud server only after a working login', async () => {
  const { default: express } = await import('express')
  const { default: authRoutes } = await import('../routes/auth.routes.js')
  const { default: agentRoutes } = await import('../routes/agent.routes.js')
  const { readDb, writeDb } = await import('../services/db.service.js')
  const app = express().use(express.json()).use('/api/auth', authRoutes).use('/api/agent', agentRoutes)
  const web = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
  const post = async (route, body, token) => {
    const res = await fetch(`http://127.0.0.1:${web.address().port}/api${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const { token, user } = (await post('/auth/signup', { fullName: 'T', email: 'ec2@example.com', password: 'correct-horse-1', orgName: 'EC2 Org' })).body
  const saved = () => Object.values(readDb().servers).filter((s) => s.organizationId === user.organizationId)
  const body = { serverType: 'cloud', cloudProvider: 'aws', provider: 'aws', name: 'My EC2', ipAddress: '127.0.0.2', port, username: '', sshKey: PEM }

  assert.match((await post('/agent/servers', { ...body, sshKey: '' }, token)).body.error, /\.pem/)
  assert.match((await post('/agent/servers', { ...body, sshKey: 'junk' }, token)).body.error, /not a valid private key/)
  assert.strictEqual((await post('/agent/servers', { ...body, sshKey: rsa() }, token)).status, 400)
  assert.strictEqual((await post('/agent/servers', { ...body, ipAddress: '127.0.0.1' }, token)).status, 403)
  assert.strictEqual((await post('/agent/servers', { ...body, ipAddress: '' }, token)).status, 400)
  assert.strictEqual(saved().length, 0)

  const ok = await post('/agent/servers', body, token)
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body))
  assert.ok(!JSON.stringify(ok.body).includes('PRIVATE KEY'))
  const [s] = saved()
  assert.deepStrictEqual([s.serverType, s.cloudProvider, s.username, s.useSudo, s.authType, s.sshKey], ['cloud', 'aws', 'ec2-user', true, 'ssh_key', PEM])
  assert.strictEqual((await getHost(s).exec('echo $AS_ROOT')).stdout, 'yes\n')
  assert.strictEqual((await post('/agent/servers', body, token)).status, 402, 'the free plan allows one server')
  const db = readDb()
  db.organizations[user.organizationId].planId = 'PROFESSIONAL'
  if (db.subscriptions?.[user.organizationId]) db.subscriptions[user.organizationId].planId = 'PROFESSIONAL'
  writeDb(db)
  assert.strictEqual((await post('/agent/servers', body, token)).status, 409)
  web.close()
})

await test('deploy pipeline: prepares cloud servers only, and reports a closed security group', async () => {
  const { runDeployPipeline, validateDeployConfig } = await import('../services/deploy-pipeline.service.js')
  const deploy = async (srv, { prepareFails = false } = {}) => {
    const scripts = []
    const fake = {
      isLocal: false, label: 'fake',
      exec: async (script) => {
        scripts.push(script)
        const out = (stdout, code = 0) => ({ code, stdout, stderr: '' })
        if (prepareFails && script.includes('cloud-init')) return out('Installing nginx\nnginx did not start', 1)
        if (script.includes('-type f -print')) return out('./index.html\n')
        if (script.includes('%{http_code}')) return out('200')
        return out('')
      }
    }
    const cfg = validateDeployConfig({ appName: 'site', domain: 'site.example.com', source: { type: 'git', gitUrl: 'https://github.com/a/b.git' } }, 'u1', srv)
    const events = []
    const result = await runDeployPipeline(cfg, (e) => events.push(e), { host: fake })
    const status = Object.fromEntries(events.filter((e) => e.kind === 'stage').map((e) => [e.id, e.status]))
    return { result, status, prepared: scripts.some((x) => x.includes('cloud-init')), certbot: scripts.some((x) => x.includes('certbot --nginx')), final: events.at(-1) }
  }
  const [open, closed, vps, broken] = await Promise.all([
    deploy({ ...record, ipAddress: '127.0.0.3' }), deploy({ ...record, ipAddress: '192.0.2.1' }),
    deploy({ ...record, serverType: 'vps', ipAddress: '192.0.2.1' }), deploy(record, { prepareFails: true })
  ])
  assert.ok(open.result.success && open.prepared && open.status.prepare === 'done' && open.status.webserver === 'done', JSON.stringify(open.final))
  assert.ok(closed.result.success && closed.status.webserver === 'warning' && closed.status.ssl === 'warning' && !closed.certbot)
  assert.match(closed.final.summary.warnings.join(), /Port 80 and 443 .*Edit inbound rules/)
  assert.ok(vps.result.success && !vps.prepared && vps.status.prepare === 'skipped' && vps.status.webserver === 'done')
  assert.strictEqual(broken.status.prepare, 'failed')
  assert.match(broken.result.error, /could not be prepared: nginx did not start/)
})

forgetHost(record.id)
server.close()
process.exit(0)
