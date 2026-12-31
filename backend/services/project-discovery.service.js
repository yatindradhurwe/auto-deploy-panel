import path from 'path'
import { parsePm2List } from './server.service.js'

/**
 * Finds the projects that live on a server — /var/www/*, /home/*\/htdocs/*, PM2 apps and the
 * nginx sites that point at them — with one script, so discovery costs a single round trip
 * on a remote server. The same script checks what is really up: which processes exist, the ports
 * they listen on and how each nginx site answers.
 */

const DISCOVERY_SCRIPT = `
echo "##PM2"; pm2 jlist 2>/dev/null
echo; echo "##NGINX"
for f in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
  [ -f "$f" ] || continue
  echo "@@FILE $f"
  grep -E '^[[:space:]]*(server_name|root|proxy_pass)[[:space:]]' "$f" 2>/dev/null
done
echo "##META"
CWDS=$(pm2 jlist 2>/dev/null | grep -o '"pm_cwd":"[^"]*"' | sed 's/"pm_cwd":"//; s/"$//' | sort -u)
for d in /var/www/*/ /home/*/htdocs/*/ $CWDS; do
  d="\${d%/}"
  [ -d "$d" ] || continue
  echo "@@DIR $d"
  r=$(readlink -f "$d" 2>/dev/null); [ -n "$r" ] && [ "$r" != "$d" ] && echo "real=$r"
  git -C "$d" config --get remote.origin.url 2>/dev/null | sed 's/^/git=/'
  git -C "$d" rev-parse --abbrev-ref HEAD 2>/dev/null | sed 's/^/branch=/'
  t=$(git -C "$d" log -1 --format=%ct 2>/dev/null); [ -n "$t" ] || t=$(stat -c %Y "$d" 2>/dev/null); [ -n "$t" ] && echo "updated=$t"
  grep -m1 -E '^PORT[[:space:]]*=' "$d/.env" 2>/dev/null | sed 's/^/env/'
  [ -f "$d/package.json" ] && echo "pkg=1"
  [ -f "$d/composer.json" ] || [ -f "$d/index.php" ] && echo "php=1"
done
echo "##PROC"; ps -eo pid=,ppid= 2>/dev/null
echo "##LISTEN"; ss -ltnpH 2>/dev/null
echo "##WEB"
if command -v curl >/dev/null 2>&1; then
  for f in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
    [ -f "$f" ] || continue
    s=http; p=80
    grep -qE '^[[:space:]]*listen[[:space:]].*443' "$f" && { s=https; p=443; }
    for n in $(grep -hE '^[[:space:]]*server_name[[:space:]]' "$f" | tr -d ';' | sed 's/server_name//' | tr -s '[:space:]' '\n' | grep -E '^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$' | grep -v '^www\.' | sort -u); do
      ( c=$(curl -gks -A AutoDeploy-Status -o /dev/null -m 5 -w '%{http_code}' --resolve "$n:$p:127.0.0.1" "$s://$n/" 2>/dev/null); echo "$n $c" ) &
    done
  done
  wait
fi
`

const redactUrl = (u) => String(u || '').replace(/(https?:\/\/)[^@/\s]+@/, '$1')

function parseOutput(stdout) {
  const sections = {}
  let current = null
  for (const line of stdout.split('\n')) {
    const m = line.match(/^##(\w+)$/)
    if (m) { current = m[1]; sections[current] = []; continue }
    if (current) sections[current].push(line)
  }

  const pm2 = parsePm2List((sections.PM2 || []).join('\n'))

  const byPath = new Map()
  const byPort = new Map()
  let site = null
  const flush = () => {
    if (!site?.domain) return
    for (const r of site.roots) {
      byPath.set(r.toLowerCase(), site.domain)
      byPath.set(r.replace(/\/(dist|build|public|frontend\/dist|frontend|public_html)\/?$/, '').toLowerCase(), site.domain)
    }
    for (const p of site.ports) byPort.set(p, site.domain)
  }
  for (const line of sections.NGINX || []) {
    if (line.startsWith('@@FILE')) { flush(); site = { domain: null, roots: [], ports: [] }; continue }
    if (!site) continue
    const t = line.trim().replace(/;$/, '')
    if (t.startsWith('server_name') && !site.domain) {
      site.domain = t.split(/\s+/).slice(1).find(n => n && !n.includes('_') && n !== 'localhost' && !n.startsWith('$'))?.replace(/^www\./, '') || null
    } else if (t.startsWith('root')) site.roots.push(t.split(/\s+/)[1])
    else if (t.startsWith('proxy_pass')) {
      const port = t.match(/(?:127\.0\.0\.1|localhost):(\d+)/)?.[1]
      if (port) site.ports.push(port)
    }
  }
  flush()

  const meta = new Map()
  let dir = null
  for (const line of sections.META || []) {
    if (line.startsWith('@@DIR ')) { dir = line.slice(6).trim(); meta.set(dir, {}); continue }
    if (!dir) continue
    const [k, ...rest] = line.split('=')
    const v = rest.join('=').trim()
    if (k === 'git') meta.get(dir).gitUrl = redactUrl(v)
    else if (k === 'branch') meta.get(dir).branch = v
    else if (k === 'envPORT') meta.get(dir).port = v.replace(/["']/g, '')
    else if (k === 'pkg') meta.get(dir).node = true
    else if (k === 'php') meta.get(dir).php = true
    else if (k === 'real') meta.get(dir).real = v
    else if (k === 'updated' && /^\d+$/.test(v)) meta.get(dir).updatedAt = Number(v) * 1000
  }

  const parents = new Map((sections.PROC || []).map(l => l.trim().split(/\s+/).map(Number)).filter(([pid]) => pid))
  const listening = [] // { port, pid }
  for (const line of sections.LISTEN || []) {
    const port = line.trim().split(/\s+/)[3]?.match(/:(\d+)$/)?.[1]
    if (port) for (const [, pid] of line.matchAll(/pid=(\d+)/g)) listening.push({ port, pid: Number(pid) })
  }
  /** Ports a process or anything it started listens on (npm/tsx start the real server as a child). */
  const portsOf = (rootPid) => [...new Set(listening.filter(({ pid }) => {
    for (let p = pid, i = 0; p > 1 && i < 20; p = parents.get(p), i++) if (p === rootPid) return true
    return false
  }).map(l => l.port))]

  const web = new Map((sections.WEB || []).map(l => l.trim().split(' ')).filter(l => l.length === 2).map(([d, code]) => [d.toLowerCase(), Number(code)]))
  return { pm2, byPath, byPort, meta, portsOf, web }
}

/**
 * 'active' (up right now), 'stopped' (its process is down) or 'idle' (nothing runs or serves it).
 * `code` is the HTTP status of the project's site, undefined when it could not be checked.
 */
export function projectStatus({ hasProcess, running, served, code }) {
  // nginx answers 502/504 when the app behind it doesn't, whatever PM2 says
  if (hasProcess) return running && code !== 502 && code !== 504 ? 'active' : 'stopped'
  // Static and PHP sites have no process of their own: they are up when the site answers
  const up = code === undefined ? served : (code >= 200 && code < 400) || code === 401
  return up ? 'active' : 'idle'
}

/**
 * @param host       executor from host.service
 * @param registered projects recorded in db.json for this server (from deployments)
 * @param options    { panelRoot } — the panel's own install, labelled specially on the panel host
 */
export async function discoverProjects(host, registered = [], { panelRoot = null } = {}) {
  const { stdout } = await host.exec(DISCOVERY_SCRIPT, { timeout: 30000 })
  const { pm2, byPath, byPort, meta, portsOf, web } = parseOutput(stdout)

  // A symlinked folder (e.g. /home/<ssh-user>/htdocs/site -> another user's site) is the same
  // project as its target: list it once, under the real path
  const aliases = new Map() // real path -> symlinked paths
  for (const [d, m] of meta) {
    if (m.real && meta.has(m.real)) aliases.set(m.real, [...(aliases.get(m.real) || []), d])
  }
  const isAlias = (d) => !!meta.get(d)?.real && meta.has(meta.get(d).real)
  const pathsOf = (d) => [d, ...(aliases.get(d) || [])]

  // Candidate project folders: /var/www/*, /home/*/htdocs/*, PM2 working dirs, registered paths
  const candidates = new Map()
  for (const d of meta.keys()) {
    if (d === '/var/www/html' || d === '/var/www' || isAlias(d)) continue
    candidates.set(d, { name: path.basename(d) })
  }
  for (const p of pm2) if (p.cwd && !candidates.has(p.cwd) && meta.has(p.cwd) && !isAlias(p.cwd)) candidates.set(p.cwd, { name: p.name })
  for (const r of registered) {
    const d = isAlias(r.path) ? meta.get(r.path).real : r.path
    if (d && !candidates.has(d)) candidates.set(d, { name: r.name, registered: r })
  }

  // Fold sub-folders (an app's backend/ run by PM2) into their project folder
  for (const d of [...candidates.keys()]) {
    const parent = [...candidates.keys()].find(o => o !== d && d.startsWith(o + '/'))
    if (parent) {
      const child = candidates.get(d)
      candidates.get(parent).pm2Name ||= child.name
      candidates.delete(d)
    }
  }

  const projects = []
  for (const [dir, c] of candidates) {
    const m = meta.get(dir) || {}
    const dirs = pathsOf(dir)
    const reg = c.registered || registered.find(r => dirs.includes(r.path))
    const procs = pm2.filter(p => dirs.some(d => p.cwd === d || p.cwd.startsWith(d + '/')))
    const folder = path.basename(dir)
    let domain = reg?.domain || dirs.map(d => byPath.get(d.toLowerCase())).find(Boolean) || null
    if (!domain) for (const [p, dom] of byPath) if (dirs.some(d => p.startsWith(d.toLowerCase() + '/'))) { domain = dom; break }
    // The port the app really listens on (the one nginx proxies to first); .env and records can be out of date
    const open = procs.filter(p => p.status === 'online' && p.pid).flatMap(p => portsOf(p.pid))
    const known = [m.port, reg?.port, ...procs.map(p => p.port)].filter(Boolean).map(String)
    const port = open.find(p => byPort.has(p) && (!domain || byPort.get(p) === domain)) || known.find(p => open.includes(p)) || open[0]
      || (procs.length ? known[0] : null) || null
    if (!domain && port && byPort.has(String(port))) domain = byPort.get(String(port))
    const running = procs.some(p => p.status === 'online')
    const status = projectStatus({ hasProcess: procs.length > 0, running, served: dirs.some(d => byPath.has(d.toLowerCase())), code: domain ? web.get(domain.replace(/^www\./, '').toLowerCase()) : undefined })
    const isPanel = panelRoot && dir === panelRoot

    projects.push({
      id: reg?.id || `proj-${folder.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
      name: isPanel ? 'AutoDeploy Panel (This Studio)' : (reg?.name || folder),
      repoName: folder,
      path: dir,
      domain: domain ? domain.replace(/^www\./, '') : null,
      gitUrl: m.gitUrl || reg?.gitUrl || '',
      // The registered branch wins (when only one record owns this folder) so a stray checkout can't steer the next publish.
      branch: (reg?.branch && registered.filter(r => r.path === dir).length <= 1 ? reg.branch : null) || (m.branch && m.branch !== 'HEAD' ? m.branch : (reg?.branch || 'main')),
      port: port ? String(port) : null,
      framework: reg?.framework || null,
      pm2Processes: procs.map(p => ({ name: p.name, status: p.status, memory: p.memory, cpu: p.cpu, restarts: p.restarts })),
      type: procs.length ? 'Active PM2 Service' : m.php ? 'PHP Website' : status === 'active' ? 'Static Website' : m.node ? 'Node.js App' : 'Web Application',
      status,
      registered: !!reg,
      // Last commit (or folder change) time, ms
      updatedAt: m.updatedAt || null
    })
  }
  return projects.sort((a, b) => (b.status === 'active') - (a.status === 'active') || a.name.localeCompare(b.name))
}
