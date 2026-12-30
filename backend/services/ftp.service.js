import net from 'net'
import tls from 'tls'
import ssh2 from 'ssh2'

const badRequest = (message) => Object.assign(new Error(message), { status: 400 })

/** Turns what people paste (`ftp://ftp.example.com/`) into a plain host name. */
export const normalizeFtpHost = (text) => String(text || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[/:].*$/, '')

/** Reads FTP replies from a socket, one complete (possibly multi-line) reply at a time. */
function replyReader(socket) {
  let buf = ''
  let waiting = null
  let failure = null
  const flush = () => {
    if (!waiting) return
    const m = /^(?:(\d{3})-[\s\S]*?\r?\n\1|(\d{3})) [^\n]*\n/.exec(buf)
    if (m || buf.startsWith('SSH-')) {
      const { resolve } = waiting
      waiting = null
      const text = m ? m[0] : buf
      buf = buf.slice(text.length)
      resolve({ code: m ? Number(m[1] || m[2]) : 0, text: text.trim() })
    } else if (failure || buf.length > 65536) {
      const { reject } = waiting
      waiting = null
      reject(failure || new Error('The server did not answer like an FTP server.'))
    }
  }
  const fail = (err) => { failure ||= err; flush() }
  const onData = (d) => { buf += d.toString('latin1'); flush() }
  socket.on('data', onData)
  socket.on('error', fail)
  socket.on('close', () => fail(new Error('The server closed the connection.')))
  return {
    next: () => new Promise((resolve, reject) => { waiting = { resolve, reject }; flush() }),
    detach: () => socket.off('data', onData)
  }
}

function testSftpLogin({ host, port, username, password }) {
  return new Promise((resolve, reject) => {
    const conn = new ssh2.Client()
    conn.on('ready', () => { conn.end(); resolve({ protocol: 'sftp' }) })
    conn.on('error', (err) => { conn.end(); reject(err.level === 'client-authentication' ? badRequest('The server rejected the username or password.') : err) })
    conn.connect({ host, port, username, password, readyTimeout: 15000 })
  })
}

/**
 * Logs in once to shared hosting and returns the protocol that worked: 'ftps', 'ftp' or 'sftp' (when an
 * SSH server answers on the port). The login is encrypted whenever the server offers it.
 */
export async function testFtpLogin({ host, port = 21, username, password, timeout = 15000 }) {
  if (/[\r\n\0]/.test(`${username}${password}`)) throw badRequest('The username or password contains invalid characters.')
  let socket = net.connect({ host, port })
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; socket.destroy() }, timeout)
  try {
    let replies = replyReader(socket)
    const send = (line) => { socket.write(`${line}\r\n`); return replies.next() }

    const hello = await replies.next()
    if (hello.text.startsWith('SSH-')) {
      socket.destroy()
      return await testSftpLogin({ host, port, username, password })
    }
    if (hello.code !== 220) throw badRequest(`The FTP server refused the connection: ${hello.text.slice(0, 200)}`)

    let protocol = 'ftp'
    if ((await send('AUTH TLS')).code === 234) {
      replies.detach()
      // Shared hosts usually present the hosting company's certificate, not one for the customer's domain
      socket = tls.connect({ socket, rejectUnauthorized: false, ...(net.isIP(host) ? {} : { servername: host }) })
      replies = replyReader(socket)
      protocol = 'ftps'
    }
    let reply = await send(`USER ${username}`)
    if (reply.code === 331) reply = await send(`PASS ${password}`)
    if (reply.code === 530) throw badRequest('The server rejected the username or password.')
    if (reply.code !== 230 && reply.code !== 232) throw badRequest(`The FTP server refused the login: ${reply.text.slice(0, 200)}`)
    socket.write('QUIT\r\n')
    return { protocol }
  } catch (err) {
    if (err.status) throw err
    if (timedOut || err.code === 'ETIMEDOUT') throw badRequest(`It did not answer on port ${port}. Check the FTP host and port.`)
    if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') throw badRequest('This host name does not exist. Check the FTP host.')
    if (err.code === 'ECONNREFUSED') throw badRequest(`Nothing is listening on port ${port}. Check the FTP port.`)
    throw badRequest(err.message)
  } finally {
    clearTimeout(timer)
    socket.end()
    setTimeout(() => socket.destroy(), 1000).unref()
  }
}
