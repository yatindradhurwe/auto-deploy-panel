import assert from 'assert'
import crypto from 'crypto'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import tls from 'tls'
import { execFileSync } from 'child_process'
import ssh2 from 'ssh2'

// Shared hosting: the FTP / FTPS / SFTP login is tested before the server is saved.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-shared-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.env.AUTODEPLOY_INTEGRATIONS_PATH = path.join(TMP, 'integrations.json')
process.env.AUTODEPLOY_DNS_PROVIDERS_PATH = path.join(TMP, 'dns-providers.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { testFtpLogin, normalizeFtpHost } = await import('../services/ftp.service.js')

const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }
const HOST = '127.0.0.2' // not recognised as the panel's own address
const listen = (s) => new Promise((r) => s.listen(0, HOST, () => r(s.address().port)))

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=other.example', '-keyout', `${TMP}/k.pem`, '-out', `${TMP}/c.pem`], { stdio: 'ignore' })
const secureContext = tls.createSecureContext({ key: fs.readFileSync(`${TMP}/k.pem`), cert: fs.readFileSync(`${TMP}/c.pem`) })
const passwordsInClear = []
const ftpServer = (withTls) => net.createServer((raw) => {
  const serve = (sock, secure) => {
    let user = ''
    sock.on('error', () => {})
    const onData = (d) => {
      const line = d.toString().trim()
      if (line === 'AUTH TLS') {
        if (!withTls) return sock.write('500 Unknown command\r\n')
        sock.off('data', onData)
        sock.write('234 Go ahead\r\n')
        return serve(new tls.TLSSocket(sock, { isServer: true, secureContext }), true)
      }
      if (line.startsWith('USER ')) { user = line.slice(5); return sock.write('331 Password\r\n') }
      if (line.startsWith('PASS ')) {
        if (!secure) passwordsInClear.push(line.slice(5))
        return sock.write(user === 'me@site.com' && line === 'PASS s3cret pw' ? '230 OK\r\n' : '530 Login incorrect\r\n')
      }
    }
    sock.on('data', onData)
  }
  serve(raw, false)
  raw.write('220-Welcome\r\n220-to 220 hosting\r\n')
  setTimeout(() => raw.write('220 Ready\r\n'), 20)
})
const ftps = ftpServer(true), ftp = ftpServer(false)
const silent = net.createServer(() => {})
const sftp = new ssh2.Server({ hostKeys: [crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey] }, (c) => {
  c.on('error', () => {})
  c.on('authentication', (ctx) => (ctx.method === 'password' && ctx.username === 'me@site.com' && ctx.password === 's3cret pw' ? ctx.accept() : ctx.reject(['password'])))
})
const [ftpsPort, ftpPort, silentPort, sftpPort] = await Promise.all([ftps, ftp, silent, sftp].map(listen))
const login = { host: HOST, username: 'me@site.com', password: 's3cret pw' }

await test('pasted FTP addresses are reduced to the host name', () => {
  assert.strictEqual(normalizeFtpHost(' ftp://ftp.example.com/public '), 'ftp.example.com')
  assert.strictEqual(normalizeFtpHost('ftp.example.com:21'), 'ftp.example.com')
  assert.strictEqual(normalizeFtpHost(undefined), '')
})

await test('logs in over FTPS, plain FTP and SFTP', async () => {
  assert.strictEqual((await testFtpLogin({ ...login, port: ftpsPort })).protocol, 'ftps')
  assert.deepStrictEqual(passwordsInClear, [], 'the password is encrypted when the server supports it')
  assert.strictEqual((await testFtpLogin({ ...login, port: ftpPort })).protocol, 'ftp')
  assert.strictEqual((await testFtpLogin({ ...login, port: sftpPort })).protocol, 'sftp')
})

await test('failed logins say what is wrong', async () => {
  for (const port of [ftpsPort, ftpPort, sftpPort]) await assert.rejects(testFtpLogin({ ...login, password: 'no', port }), /rejected the username or password/)
  await assert.rejects(testFtpLogin({ ...login, port: silentPort, timeout: 200 }), /did not answer on port/)
  await assert.rejects(testFtpLogin({ ...login, port: 1 }), /Nothing is listening/)
  await assert.rejects(testFtpLogin({ ...login, username: 'a\r\nDELE x', port: ftpPort }), /invalid characters/)
})

await test('POST /api/agent/servers saves shared hosting only after a working login', async () => {
  const { default: express } = await import('express')
  const { default: authRoutes } = await import('../routes/auth.routes.js')
  const { default: agentRoutes } = await import('../routes/agent.routes.js')
  const { readDb } = await import('../services/db.service.js')
  const app = express().use(express.json()).use('/api/auth', authRoutes).use('/api/agent', agentRoutes)
  const web = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
  const post = async (route, body, token) => {
    const res = await fetch(`http://127.0.0.1:${web.address().port}/api${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const { token, user } = (await post('/auth/signup', { fullName: 'T', email: 'shared@example.com', password: 'correct-horse-1', orgName: 'Shared Org' })).body
  const saved = () => Object.values(readDb().servers).filter((s) => s.organizationId === user.organizationId)
  // As sent by the Server Nodes page, which also includes its unused VPS defaults
  const body = { serverType: 'shared', provider: 'cpanel', name: 'Host', ipAddress: 'https://cpanel.example.com:2083', port: 22, username: 'root', password: '', ftpHost: `ftp://${HOST}/`, ftpPort: ftpsPort, ftpUser: login.username, ftpPassword: login.password, webRootPath: '/htdocs' }

  assert.match((await post('/agent/servers', { ...body, ftpPassword: '' }, token)).body.error, /FTP username and password/)
  assert.match((await post('/agent/servers', { ...body, ftpPassword: 'no' }, token)).body.error, /rejected the username or password/)
  assert.strictEqual((await post('/agent/servers', { ...body, ftpHost: '127.0.0.1' }, token)).status, 403)
  assert.strictEqual((await post('/agent/servers', { ...body, ftpHost: 'bad host' }, token)).status, 400)
  assert.strictEqual((await post('/agent/servers', { ...body, ftpPort: 99999 }, token)).status, 400)
  assert.strictEqual(saved().length, 0)

  const ok = await post('/agent/servers', body, token)
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body))
  assert.ok(!JSON.stringify(ok.body).includes(login.password))
  const [s] = saved()
  assert.deepStrictEqual([s.ipAddress, s.port, s.username, s.password, s.ftpHost, s.ftpPort, s.ftpUser, s.webRootPath], [HOST, ftpsPort, login.username, login.password, HOST, ftpsPort, login.username, '/htdocs'])
  web.close()
})

process.exit(0)
