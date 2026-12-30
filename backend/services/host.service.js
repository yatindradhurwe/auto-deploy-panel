import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { spawn } from 'child_process'
import { Transform } from 'stream'
import ssh2 from 'ssh2'

const { Client, utils: sshUtils } = ssh2

/**
 * One way to operate on a server, whichever server it is.
 *
 * getHost(server) returns an executor with the same API for the panel's own machine (direct
 * process/fs calls) and for any connected server (a pooled SSH connection + SFTP):
 *
 *   exec(script, { cwd, timeout, input, onData })  -> { code, stdout, stderr }   (bash script)
 *   run(cmd, args, opts)                            -> same, arguments safely quoted
 *   readFile(p, { encoding, maxBytes }) / writeFile(p, data, { mode })
 *   stat(p) / lstat(p) / readdir(p) / exists(p) / realpath(p)
 *   mkdir(p) / rm(p) / rename(a, b) / putFile(localPath, remotePath, { onProgress }) / fetchFile(remote, local)
 *
 * Callers never need to know whether the server is local.
 */

export const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
const PATH_PREFIX = 'export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"; [ -d "$HOME/.nvm/versions/node" ] && export PATH="$PATH:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" | tail -n 1)/bin"; '
const PANEL_PUBLIC_IP = process.env.PANEL_PUBLIC_IP || '187.127.165.128'

const httpError = (status, message) => Object.assign(new Error(message), { status })

/** True when the server record describes the machine the panel runs on. */
/**
 * Bash snippet defining `G`, which runs git in the current folder as the folder's owner. git refuses
 * repos owned by another user ("dubious ownership"), and running it as root there would let that user's
 * .git/config run code as root; as the owner it's safe and new files keep the site user's ownership.
 */
export const GIT_AS_OWNER = 'OWNER=$(stat -c %U .); if [ "$OWNER" != root ] && [ "$(id -u)" = 0 ]; then G() { runuser -u "$OWNER" -- env HOME="$(getent passwd "$OWNER" | cut -d: -f6)" git "$@"; }; else G() { git "$@"; }; fi\n'

/** Runs git with `args` in `dir` as the folder's owner (see GIT_AS_OWNER). */
export const runGit = (host, dir, args, opts = {}) => host.exec(`${GIT_AS_OWNER}G ${args.map(q).join(' ')}`, { cwd: dir, ...opts })

export function isLocalServer(server) {
  if (!server) return true
  const addr = server.ipAddress || server.hostname
  if (!addr) return true
  if (['localhost', '127.0.0.1', '::1', PANEL_PUBLIC_IP].includes(addr)) return true
  if (addr === os.hostname()) return true
  return Object.values(os.networkInterfaces()).flat().some(i => i && i.address === addr)
}

/** Strips credentials before a server record leaves the backend. */
export function publicServer(server) {
  if (!server) return server
  const secret = /password|sshKey|privateKey|apiToken|apiKey|agentToken|secret/i
  const out = {}
  for (const [k, v] of Object.entries(server)) if (!secret.test(k)) out[k] = v
  out.hasPassword = !!server.password
  out.hasSshKey = !!server.sshKey
  out.isLocal = isLocalServer(server)
  return out
}

// ---------------------------------------------------------------------------------------------
// Local host
// ---------------------------------------------------------------------------------------------

class LocalHost {
  constructor(server) {
    this.isLocal = true
    this.id = server?.id || 'local'
    this.label = server?.name || 'This server'
  }

  exec(script, { cwd, timeout = 120000, input = null, onData = null, env = null, signal = null } = {}) {
    return new Promise((resolve, reject) => {
      // The script goes into a private temp file, so secrets in it never show up in `ps`
      const file = path.join(os.tmpdir(), `.ad-${process.pid}-${crypto.randomBytes(6).toString('hex')}.sh`)
      fs.writeFileSync(file, PATH_PREFIX + script, { mode: 0o600 })
      const child = spawn('bash', [file], { cwd: cwd || undefined, env: env || process.env })
      child.on('close', () => fs.rm(file, { force: true }, () => {}))
      signal?.addEventListener('abort', () => { stderr += '\n[stopped]'; child.kill('SIGKILL') }, { once: true })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => { child.kill('SIGKILL'); stderr += `\n[timed out after ${Math.round(timeout / 1000)}s]` }, timeout)
      child.stdout.on('data', (d) => { const s = d.toString(); if (stdout.length < 20e6) stdout += s; onData?.(s, false) })
      child.stderr.on('data', (d) => { const s = d.toString(); if (stderr.length < 20e6) stderr += s; onData?.(s, true) })
      child.on('error', (e) => { clearTimeout(timer); reject(e) })
      child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }) })
      if (input !== null) child.stdin.end(input)
      else child.stdin.end()
    })
  }

  run(cmd, args = [], opts) { return this.exec([cmd, ...args].map(q).join(' '), opts) }

  async readFile(p, { encoding = 'utf8', maxBytes = null } = {}) {
    if (maxBytes) {
      const fh = await fs.promises.open(p, 'r')
      try {
        const buf = Buffer.alloc(maxBytes)
        const { bytesRead } = await fh.read(buf, 0, maxBytes, 0)
        return encoding ? buf.subarray(0, bytesRead).toString(encoding) : buf.subarray(0, bytesRead)
      } finally { await fh.close() }
    }
    return fs.promises.readFile(p, encoding || undefined)
  }

  async writeFile(p, data, { mode } = {}) {
    await fs.promises.writeFile(p, data, mode ? { mode } : undefined)
  }

  async stat(p) {
    try { return toStat(await fs.promises.stat(p)) } catch { return null }
  }

  async lstat(p) {
    try { return toStat(await fs.promises.lstat(p)) } catch { return null }
  }

  async readdir(p) {
    const entries = await fs.promises.readdir(p, { withFileTypes: true })
    const out = []
    for (const e of entries) {
      let isDirectory = e.isDirectory()
      let size = 0
      if (e.isSymbolicLink() || e.isFile()) {
        try { const st = await fs.promises.stat(path.join(p, e.name)); isDirectory = st.isDirectory(); size = st.size } catch { /* dangling */ }
      }
      out.push({ name: e.name, isDirectory, isFile: !isDirectory, isSymbolicLink: e.isSymbolicLink(), size })
    }
    return out
  }

  async exists(p) { return !!(await this.lstat(p)) }
  async realpath(p) { return fs.promises.realpath(p) }
  async mkdir(p) { await fs.promises.mkdir(p, { recursive: true }) }
  async rm(p) { await fs.promises.rm(p, { recursive: true, force: true }) }
  async rename(a, b) { await fs.promises.rename(a, b) }

  async putFile(local, remote, { onProgress } = {}) {
    await fs.promises.copyFile(local, remote)
    onProgress?.(1)
  }

  async fetchFile(remote, local) { await fs.promises.copyFile(remote, local) }
  close() {}
}

function toStat(st) {
  return { isDirectory: st.isDirectory(), isFile: st.isFile(), isSymbolicLink: st.isSymbolicLink?.() || false, size: st.size, mtimeMs: st.mtimeMs, mode: st.mode }
}

// ---------------------------------------------------------------------------------------------
// Remote host over SSH (one pooled connection per server)
// ---------------------------------------------------------------------------------------------

const MAX_CHANNELS = 4 // OpenSSH allows 10 sessions per connection by default; SFTP and aborts need spares

/** ssh2 connection settings for a server record. */
export function connectConfigFor(s) {
  const label = s.name || s.ipAddress
  const cfg = {
    host: s.ipAddress || s.hostname,
    port: Number(s.port) && Number(s.port) !== 21 ? Number(s.port) : 22,
    username: s.username || 'root',
    readyTimeout: 15000,
    keepaliveInterval: 20000,
    keepaliveCountMax: 3
  }
  if (s.sshKey) cfg.privateKey = s.sshKey
  if (s.password) cfg.password = s.password
  if (!cfg.privateKey && !cfg.password) throw httpError(400, `No SSH password or key is stored for ${label}. Edit the server and add its credentials.`)
  return cfg
}

class RemoteHost {
  constructor(server) {
    this.isLocal = false
    this.sudo = '' // command prefix that runs as root (see SudoHost)
    this.id = server.id
    this.label = server.name || server.ipAddress
    this.server = server
    this.conn = null
    this.connecting = null
    this.sftpSession = null
    this.active = 0
    this.waiters = []
    this.idleTimer = null
  }

  connectConfig() {
    return connectConfigFor(this.server)
  }

  async connect() {
    if (this.conn) return this.conn
    if (this.connecting) return this.connecting
    this.connecting = new Promise((resolve, reject) => {
      const conn = new Client()
      conn.on('ready', () => { this.conn = conn; this.connecting = null; resolve(conn) })
      conn.on('error', (err) => {
        this.connecting = null
        this.drop()
        reject(Object.assign(
          httpError(502, `Cannot connect to ${this.label}: ${err.level === 'client-authentication' ? 'SSH login was rejected (check the username/password or key)' : err.message}`),
          { reason: err.level === 'client-authentication' ? 'auth' : err.level === 'client-timeout' || err.code === 'ETIMEDOUT' ? 'timeout' : 'network' }
        ))
      })
      conn.on('close', () => this.drop())
      try { conn.connect(this.connectConfig()) } catch (e) { this.connecting = null; reject(e) }
    })
    return this.connecting
  }

  drop() {
    if (this.conn) { try { this.conn.end() } catch { /* ignore */ } }
    this.conn = null
    this.sftpSession = null
  }

  touch() {
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => this.drop(), 5 * 60 * 1000)
  }

  async channel(fn) {
    if (this.active >= MAX_CHANNELS) await new Promise(r => this.waiters.push(r))
    this.active++
    try {
      for (let attempt = 0; ; attempt++) {
        const conn = await this.connect()
        this.touch()
        try {
          return await fn(conn)
        } catch (err) {
          // The server refused a new session (MaxSessions): wait for one to free up
          if (/Channel open failure/.test(err.message) && attempt < 6) { await new Promise(r => setTimeout(r, 250 * (attempt + 1))); continue }
          throw err
        }
      }
    } finally {
      this.active--
      this.waiters.shift()?.()
    }
  }

  exec(script, { cwd, timeout = 120000, input = null, onData = null, signal = null } = {}) {
    const full = PATH_PREFIX + (cwd ? `cd ${q(cwd)} || exit 1; ` : '') + script
    // The script travels base64-encoded into a private temp file (no quoting through two shells,
    // no secrets in argv) and runs in its own process group so Stop can kill all of it
    const tag = `/tmp/.ad-${crypto.randomBytes(8).toString('hex')}`
    const cmd = `umask 077; F=${tag}; echo ${Buffer.from(full).toString('base64')} | base64 -d > "$F"; setsid ${this.sudo}bash "$F" <&0 & P=$!; echo $P > "$F.pid"; wait $P; rc=$?; rm -f "$F" "$F.pid"; exit $rc`
    return this.channel((conn) => new Promise((resolve, reject) => {
      conn.exec(cmd, (err, stream) => {
        if (err) return reject(err)
        let stdout = ''
        let stderr = ''
        let settled = false
        const finish = (code) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ code, stdout, stderr }) }
        const kill = (why) => {
          stderr += `\n[${why}]`
          // Kill the whole process group on the server, then stop waiting for it
          conn.exec(`${this.sudo}bash -c "kill -KILL -- -$(cat ${tag}.pid 2>/dev/null)" 2>/dev/null; rm -f ${tag} ${tag}.pid`, (e, s2) => { if (!e) s2.on('close', () => {}).resume() })
          try { stream.close() } catch { /* already closed */ }
          finish(137)
        }
        const timer = setTimeout(() => kill(`timed out after ${Math.round(timeout / 1000)}s`), timeout)
        signal?.addEventListener('abort', () => kill('stopped'), { once: true })
        stream.on('data', (d) => { const s = d.toString(); if (stdout.length < 20e6) stdout += s; onData?.(s, false) })
        stream.stderr.on('data', (d) => { const s = d.toString(); if (stderr.length < 20e6) stderr += s; onData?.(s, true) })
        stream.on('close', (code) => finish(code ?? 1))
        if (input !== null) stream.end(input)
        else stream.end()
      })
    }))
  }

  run(cmd, args = [], opts) { return this.exec([cmd, ...args].map(q).join(' '), opts) }

  async sftp() {
    if (this.sftpSession) return this.sftpSession
    const conn = await this.connect()
    this.sftpSession = await new Promise((resolve, reject) => conn.sftp((err, s) => (err ? reject(err) : resolve(s))))
    this.sftpSession.on('close', () => { this.sftpSession = null })
    return this.sftpSession
  }

  async sftpCall(method, ...args) {
    const s = await this.sftp()
    this.touch()
    return new Promise((resolve, reject) => s[method](...args, (err, res) => (err ? reject(err) : resolve(res))))
  }

  async readFile(p, { encoding = 'utf8', maxBytes = null } = {}) {
    if (maxBytes) {
      const { stdout } = await this.exec(`head -c ${Number(maxBytes)} ${q(p)} | base64 -w0`)
      const buf = Buffer.from(stdout, 'base64')
      return encoding ? buf.toString(encoding) : buf
    }
    const buf = await this.sftpCall('readFile', p)
    return encoding ? buf.toString(encoding) : buf
  }

  async writeFile(p, data, { mode } = {}) {
    await this.sftpCall('writeFile', p, data, mode ? { mode } : {})
  }

  async stat(p) {
    try { return sftpStat(await this.sftpCall('stat', p)) } catch { return null }
  }

  async lstat(p) {
    try { return sftpStat(await this.sftpCall('lstat', p)) } catch { return null }
  }

  async readdir(p) {
    const list = await this.sftpCall('readdir', p)
    const out = []
    for (const e of list) {
      let isDirectory = e.attrs.isDirectory()
      let size = e.attrs.size
      const isSymbolicLink = e.attrs.isSymbolicLink()
      if (isSymbolicLink) {
        const st = await this.stat(path.posix.join(p, e.filename))
        if (st) { isDirectory = st.isDirectory; size = st.size }
      }
      out.push({ name: e.filename, isDirectory, isFile: !isDirectory, isSymbolicLink, size })
    }
    return out
  }

  async exists(p) { return !!(await this.lstat(p)) }

  async realpath(p) {
    const { code, stdout } = await this.run('realpath', ['-e', p])
    if (code !== 0) throw httpError(404, `${p} does not exist`)
    return stdout.trim()
  }

  async mkdir(p) { await this.run('mkdir', ['-p', p]) }
  async rm(p) { await this.run('rm', ['-rf', '--', p]) }

  async rename(a, b) {
    const r = await this.run('mv', ['-f', '--', a, b])
    if (r.code !== 0) throw new Error(r.stderr.trim() || 'rename failed')
  }

  async putFile(local, remote, { onProgress } = {}) {
    const s = await this.sftp()
    const size = fs.statSync(local).size || 1
    await new Promise((resolve, reject) => s.fastPut(local, remote, { step: (sent) => onProgress?.(sent / size) }, (err) => (err ? reject(err) : resolve())))
  }

  async fetchFile(remote, local) {
    const s = await this.sftp()
    await new Promise((resolve, reject) => s.fastGet(remote, local, (err) => (err ? reject(err) : resolve())))
  }

  close() { this.drop() }
}

/** True when the panel logs in as an ordinary user and works as root through sudo. */
export const usesSudo = (server) => !!server?.useSudo && (server.username || 'root') !== 'root'

/**
 * A server whose login is an ordinary user with passwordless sudo, as on cloud images (EC2's `ubuntu`
 * or `ec2-user`). Everything runs as root, like on a server connected with a root login. SFTP would
 * run as the login user, so file operations go through commands instead.
 */
class SudoHost extends RemoteHost {
  constructor(server) {
    super(server)
    this.sudo = 'sudo -n -H '
  }

  /** Runs one command as root with binary-safe input and output. `input` is a Buffer/string or a stream. */
  raw(args, { input = null, output = null } = {}) {
    return this.channel((conn) => new Promise((resolve, reject) => {
      conn.exec(this.sudo + args.map(q).join(' '), (err, stream) => {
        if (err) return reject(err)
        const chunks = []
        let stderr = ''
        let failure = null
        const fail = (e) => { failure = failure || e; try { stream.close() } catch { /* already closed */ } }
        const written = output ? new Promise((r) => { output.on('finish', r); output.on('error', (e) => { fail(e); r() }) }) : null
        if (output) stream.pipe(output)
        else stream.on('data', (d) => chunks.push(d))
        stream.stderr.on('data', (d) => { stderr += d })
        stream.on('error', fail)
        stream.on('close', async (code) => {
          if (output) { output.end(); await written }
          if (failure) return reject(failure)
          if (code !== 0) return reject(Object.assign(new Error(stderr.trim() || `Command failed (exit ${code})`), /No such file/.test(stderr) ? { code: 'ENOENT' } : {}))
          resolve(Buffer.concat(chunks))
        })
        if (input?.pipe) { input.on('error', fail); input.pipe(stream) } else stream.end(input ?? undefined)
      })
    }))
  }

  async readFile(p, opts = {}) {
    if (opts.maxBytes) return super.readFile(p, opts)
    const buf = await this.raw(['cat', '--', p])
    const encoding = opts.encoding === undefined ? 'utf8' : opts.encoding
    return encoding ? buf.toString(encoding) : buf
  }

  async writeFile(p, data, { mode } = {}) {
    // Like fs.writeFile, the mode only applies to files that don't exist yet
    const create = mode ? `[ -e "$1" ] || install -m ${mode.toString(8)} /dev/null "$1" || exit 1; ` : ''
    await this.raw(['sh', '-c', `${create}cat > "$1"`, 'sh', p], { input: data })
  }

  async statWith(flags, p) {
    try {
      const [size, mtime, hex] = (await this.raw(['stat', ...flags, '-c', '%s %Y %f', '--', p])).toString().trim().split(' ')
      const mode = parseInt(hex, 16)
      const kind = mode & 0o170000
      return { isDirectory: kind === 0o040000, isFile: kind === 0o100000, isSymbolicLink: kind === 0o120000, size: Number(size), mtimeMs: Number(mtime) * 1000, mode }
    } catch { return null }
  }

  stat(p) { return this.statWith(['-L'], p) }
  lstat(p) { return this.statWith([], p) }

  async readdir(p) {
    const f = (await this.raw(['find', '-H', p, '-mindepth', '1', '-maxdepth', '1', '-printf', '%f\\0%y\\0%s\\0'])).toString().split('\0')
    const out = []
    for (let i = 0; i + 2 < f.length; i += 3) {
      const isSymbolicLink = f[i + 1] === 'l'
      const target = isSymbolicLink ? await this.stat(path.posix.join(p, f[i])) : null
      const isDirectory = target ? target.isDirectory : f[i + 1] === 'd'
      out.push({ name: f[i], isDirectory, isFile: !isDirectory, isSymbolicLink, size: target ? target.size : Number(f[i + 2]) })
    }
    return out
  }

  async putFile(local, remote, { onProgress } = {}) {
    const size = fs.statSync(local).size || 1
    let sent = 0
    // A transform keeps the file paused until the SSH channel is open (a 'data' listener would start it early)
    const input = new Transform({ transform(d, _enc, next) { sent += d.length; onProgress?.(sent / size); next(null, d) } })
    fs.createReadStream(local).on('error', (e) => input.destroy(e)).pipe(input)
    await this.raw(['sh', '-c', 'cat > "$1"', 'sh', remote], { input })
  }

  async fetchFile(remote, local) {
    await this.raw(['cat', '--', remote], { output: fs.createWriteStream(local) })
  }
}

const remoteHost = (server) => (usesSudo(server) ? new SudoHost(server) : new RemoteHost(server))

function sftpStat(a) {
  return { isDirectory: a.isDirectory(), isFile: a.isFile(), isSymbolicLink: a.isSymbolicLink(), size: a.size, mtimeMs: (a.mtime || 0) * 1000, mode: a.mode }
}

// ---------------------------------------------------------------------------------------------
// Pool
// ---------------------------------------------------------------------------------------------

const pool = new Map() // server id -> { fingerprint, host }

const fingerprint = (s) => crypto.createHash('sha1').update(JSON.stringify([s.ipAddress, s.hostname, s.port, s.username, s.password, s.sshKey, usesSudo(s)])).digest('hex')

/**
 * Throws when a super admin has blocked this server: nothing may connect to it until it is unblocked.
 */
export function assertServerUsable(server) {
  if (server && server.blocked) {
    throw Object.assign(new Error(`${server.name || 'This server'} has been blocked by the platform administrator.${server.blockedReason ? ` Reason: ${server.blockedReason}` : ''} Contact support to restore access.`), { status: 403, code: 'SERVER_BLOCKED' })
  }
}

/** Executor for a server record (null/undefined = the panel's own machine). */
export function getHost(server) {
  assertServerUsable(server)
  if (isLocalServer(server)) {
    const key = `local:${server?.id || 'local'}`
    if (!pool.has(key)) pool.set(key, { host: new LocalHost(server) })
    return pool.get(key).host
  }
  const fp = fingerprint(server)
  const cached = pool.get(server.id)
  if (cached && cached.fingerprint === fp) return cached.host
  cached?.host.close()
  const host = remoteHost(server)
  pool.set(server.id, { fingerprint: fp, host })
  return host
}

/** Executor for the server selected in the request (X-Server-Id). */
export const hostFor = (req) => getHost(req.tenant?.server || null)

/** Drops a pooled connection (after a server is edited or deleted). */
export function forgetHost(serverId) {
  const cached = pool.get(serverId)
  if (cached) { cached.host.close(); pool.delete(serverId) }
}

/** Opens a throwaway connection with the given credentials and returns basic facts. */
export async function testServerConnection(server) {
  const host = isLocalServer(server) ? new LocalHost(server) : remoteHost({ ...server, id: `test-${Date.now()}` })
  try {
    const { code, stdout } = await host.exec('. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME"; uname -m; nproc; command -v node >/dev/null && node -v || echo none; command -v pm2 >/dev/null && echo pm2 || echo nopm2; command -v nginx >/dev/null && echo nginx || echo nonginx', { timeout: 20000 })
    if (code !== 0) throw new Error('The test command failed on the server.')
    const [osName, arch, cores, node, pm2, nginx] = stdout.trim().split('\n')
    return { ok: true, os: `${osName || 'Linux'} (${arch || ''})`.trim(), cores: Number(cores) || null, node: node === 'none' ? null : node, pm2: pm2 === 'pm2', nginx: nginx === 'nginx' }
  } finally {
    host.close()
  }
}

// ---------------------------------------------------------------------------------------------
// Cloud servers (AWS EC2, …): key login as the image's default user, root through sudo
// ---------------------------------------------------------------------------------------------

/** Cleans up a pasted or uploaded private key (.pem / OpenSSH / .ppk) and explains what is wrong with a bad one. */
export function normalizePrivateKey(text) {
  const key = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!key) return ''
  if (/^(ssh-|ecdsa-)/.test(key)) throw httpError(400, 'This is a public key. Use the private key file (.pem) you downloaded when the key pair was created.')
  const parsed = sshUtils.parseKey(`${key}\n`)
  if (parsed instanceof Error) {
    if (/encrypted|passphrase/i.test(parsed.message)) throw httpError(400, 'This private key is protected with a passphrase. Use a key without one.')
    throw httpError(400, 'This is not a valid private key. Upload the whole .pem file, including its BEGIN and END lines.')
  }
  return `${key}\n`
}

const DEFAULT_USERS = { aws: ['ubuntu', 'ec2-user', 'admin'] } // Ubuntu, Amazon Linux / RHEL, Debian
const OTHER_USERS = ['root', 'ubuntu', 'debian']

/**
 * Finds a working login for a cloud server and checks that the panel can act as root on it.
 * Without a username the default users of the provider's images are tried.
 * Returns { username, useSudo, facts }.
 */
export async function connectCloudServer({ cloudProvider = 'aws', username, ...target }) {
  const users = username ? [username] : DEFAULT_USERS[cloudProvider] || OTHER_USERS
  for (const user of users) {
    const server = { ...target, username: user }
    try {
      await testServerConnection(server)
    } catch (err) {
      if (err.reason === 'auth' && user !== users.at(-1)) continue
      if (err.reason === 'auth') throw httpError(400, `The server rejected the login (tried ${users.join(', ')}). Check that this is the instance's own key pair${username ? ' and username' : ', or enter the username yourself'}.`)
      if (err.reason === 'timeout') throw httpError(400, `${target.ipAddress} did not answer on port ${target.port || 22}. Check that the instance is running, that this is its public address, and that its security group / firewall allows inbound SSH from ${PANEL_PUBLIC_IP}.`)
      throw httpError(400, err.message)
    }
    const useSudo = user !== 'root'
    try {
      return { username: user, useSudo, facts: await testServerConnection({ ...server, useSudo }) }
    } catch {
      throw httpError(400, `Logged in as ${user}, but this user cannot use sudo without a password, which the panel needs to install and configure software.`)
    }
  }
}

/** Whether a TCP port answers from the internet side. A refused connection still means the firewall lets it through. */
export function portReachable(address, port, timeout = 6000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: address, port })
    const done = (open) => { socket.destroy(); resolve(open) }
    socket.setTimeout(timeout, () => done(false))
    socket.on('connect', () => done(true))
    socket.on('error', (e) => done(e.code === 'ECONNREFUSED'))
  })
}
