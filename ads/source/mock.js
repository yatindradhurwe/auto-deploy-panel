// Injected before the panel loads: answers every /api/ call with demo data, so no real server or customer is involved.
(() => {
  if (window.top !== window) return
  const now = Date.now()
  const user = { id: 'demo', name: 'Demo User', email: 'demo@mybrand.example', role: 'admin', portal: 'panel', organizationId: 'org-demo', organizationName: 'My Brand' }
  localStorage.setItem('autodeploy_token', 'demo')
  localStorage.setItem('autodeploy_user', JSON.stringify(user))
  localStorage.setItem('autodeploy_portal', 'panel')
  localStorage.setItem('autodeploy_theme', 'light')

  const servers = [
    { id: 's1', name: 'Production', ipAddress: '203.0.113.10', status: 'online', cpu: 18, ram: 42, disk: 31, activeApps: 6 },
    { id: 's2', name: 'Staging', ipAddress: '203.0.113.24', status: 'online', cpu: 7, ram: 28, disk: 22, activeApps: 3 },
    { id: 's3', name: 'Client sites', ipAddress: '198.51.100.7', status: 'online', cpu: 34, ram: 57, disk: 48, activeApps: 9 }
  ]
  const p = (name, type, db, h, extra = {}) => ({
    id: name, name, repoName: name, path: `/var/www/${name}`, domain: `${name}.mybrand.example`, type, status: 'active', access: 'owner', branch: 'main',
    updatedAt: now - h * 3600e3, dbInfo: db ? { type: 'postgresql', label: db, isSelfHosted: true, database: name.replace(/-/g, '_') } : { type: 'none' }, pm2Processes: [], ...extra
  })
  const projects = [
    p('bloom-shop', 'Next.js', 'PostgreSQL', 0.02), p('booking-app', 'React + Express', 'PostgreSQL', 5),
    p('restaurant-menu', 'React (Vite)', null, 26), p('crm-portal', 'Laravel', 'MySQL', 50), p('portfolio', 'Static website', null, 90)
  ]
  const repo = (n, lang, priv) => ({ full_name: `mybrand/${n}`, name: n, clone_url: `https://github.com/mybrand/${n}.git`, default_branch: 'main', private: priv, language: lang, updated_at: new Date(now).toISOString(), pushed_at: new Date(now).toISOString() })
  const STAGES = [['connect', 'Connecting to server'], ['dns', 'Pointing the domain'], ['prepare', 'Preparing the server'], ['source', 'Getting source code'], ['analyze', 'Detecting app type'], ['database', 'Setting up database'], ['env', 'Writing configuration'], ['install', 'Installing dependencies'], ['build', 'Building app'], ['service', 'Starting app'], ['webserver', 'Configuring web server'], ['ssl', 'Securing with HTTPS'], ['verify', 'Checking the live site']]
  const provider = { id: 'claude', label: 'Claude', model: 'claude-opus-5-5', configured: true }
  const session = { id: 'c1', provider: 'claude', providerLabel: 'Claude', model: provider.model, title: 'New Year sale banner', status: 'idle', transcript: [], changedFiles: [], metered: false }
  const reply = [
    { type: 'tool', id: 't1', name: 'edit', summary: 'view app/page.tsx', output: '' },
    { type: 'tool', id: 't2', name: 'edit', summary: 'create components/SaleBanner.tsx', output: '', changed: true },
    { type: 'tool', id: 't3', name: 'edit', summary: 'edit app/page.tsx', output: '', changed: true },
    { type: 'tool', id: 't4', name: 'bash', summary: 'npm run build', output: '' },
    { type: 'assistant', text: 'Done. The **New Year banner** is at the top of your home page, and the build passes.' },
    { type: 'done', changedFiles: ['components/SaleBanner.tsx', 'app/page.tsx'] }
  ]

  const routes = [
    [/auth\/platform-status/, () => ({ allowSignups: true })],
    [/auth\/me/, () => ({ user })],
    [/agent\/servers/, () => ({ servers, canManage: true })],
    [/studio\/servers/, () => ({ servers })],
    [/server-metrics/, () => ({ success: true, server: servers[0] })],
    [/shared-with-me/, () => ({ shares: [], fullAccess: true })],
    [/studio\/projects/, () => ({ projects: sessionStorage.demoDeployed ? projects : projects.slice(1) })],
    [/preview-check/, () => ({ reachable: true, embeddable: true, finalUrl: 'https://bloom-shop.mybrand.example/' })],
    [/github-account/, () => ({ connected: true, login: 'mybrand', name: 'My Brand', avatarUrl: '', oauthAvailable: true })],
    [/github-repos/, () => ({ repos: [repo('bloom-shop', 'TypeScript', true), repo('booking-app', 'JavaScript', true), repo('restaurant-menu', 'JavaScript', false), repo('crm-portal', 'PHP', true)] })],
    [/git-branches/, () => ({ branches: ['main', 'dev'], defaultBranch: 'main', gitUrl: 'https://github.com/mybrand/bloom-shop.git' })],
    [/analyze-git/, () => ({ branch: 'main', analysis: { type: 'node-ssr', framework: 'Next.js', label: 'Node SSR app', fileCount: 148, database: { engines: ['postgresql'] }, evidence: ['next found in package.json', 'Build: npm run build', 'PostgreSQL client detected'] } })],
    [/deploy\/dns\/check/, () => ({ check: { status: 'free', detail: 'This address is free.' } })],
    [/deploy\/dns/, () => ({ connection: { connected: true, provider: 'hostinger', label: 'Hostinger', zones: ['mybrand.example'], providers: [], canManage: true } })],
    [/deploy\/deploy/, () => ({ deployId: 'd1', stages: STAGES.map(([id, label]) => ({ id, label })) })],
    [/ai\/agent\/status/, () => ({ status: { providers: [provider], defaultProvider: 'claude', metered: false } })],
    [/ai\/agent\/sessions\?/, () => ({ sessions: [] })],
    [/ai\/agent\/sessions(\/c1)?$/, () => ({ session: { ...session } })]
  ]
  window.__unmocked = []

  const realFetch = window.fetch.bind(window)
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url
    if (!/\/api\//.test(url)) return realFetch(input, init)
    if (/sessions\/c1\/message/.test(url)) {
      const text = JSON.parse(init.body).prompt
      const user = { type: 'user', text }
      session.transcript = [user, ...reply]
      session.changedFiles = [{ file: 'a' }, { file: 'b' }]
      const enc = new TextEncoder()
      const body = new ReadableStream({
        start(c) {
          const at = (ms, ev) => setTimeout(() => c.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`)), ms)
          at(30, user)
          reply.slice(0, 4).forEach((ev, i) => { at(300 + i * 480, { type: 'tool_start', name: ev.name, summary: ev.summary }); at(700 + i * 480, ev) })
          const words = reply[4].text.split(' ')
          words.forEach((w, i) => at(2260 + i * 38, { type: 'text_delta', text: `${w} ` }))
          at(2950, reply[4]); at(2980, reply[5])
          setTimeout(() => c.close(), 3010)
        }
      })
      return Promise.resolve(new Response(body, { status: 200 }))
    }
    const hit = routes.find(([re]) => re.test(url))
    if (!hit) window.__unmocked.push(url)
    const data = { success: true, ...(hit ? hit[1]() : {}) }
    return new Promise((r) => setTimeout(() => r(new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } })), 60))
  }

  window.EventSource = class {
    constructor() {
      const send = (ms, ev) => setTimeout(() => !this.closed && this.onmessage?.({ data: JSON.stringify(ev) }), ms)
      setTimeout(() => this.onopen?.(), 20)
      const dur = { install: 620, build: 620 }
      let t = 120
      STAGES.forEach(([id], i) => {
        const d = dur[id] || 210
        send(t, { kind: 'stage', id, status: 'running' })
        const from = i / STAGES.length, to = (i + 1) / STAGES.length
        for (let k = 1; k <= 4; k++) send(t + (d * k) / 4, { kind: 'progress', percent: Math.round((from + ((to - from) * k) / 4) * 100) })
        t += d
        send(t, { kind: 'stage', id, status: 'done' })
      })
      setTimeout(() => { sessionStorage.demoDeployed = 1 }, t)
      send(t + 200, { kind: 'result', status: 'success', url: 'https://bloom-shop.mybrand.example', summary: { framework: 'Next.js' } })
    }
    close() { this.closed = true }
  }
})()
