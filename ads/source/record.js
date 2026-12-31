// Drives the real panel UI (built files + demo data) on a virtual clock and saves one image per 1/30 s.
// DRY=1 saves only a still at each mark, to check the flow quickly.
const { chromium } = require('playwright-core')
const fs = require('fs')
const path = require('path')
const shop = require('./shop.js')
const DRY = !!process.env.DRY
const DESK = !!process.env.DESKTOP // DESKTOP=1 records the desktop layout into framesd/
const OUT = path.join(__dirname, (DRY ? 'dry' : 'frames') + (DESK ? 'd' : ''))
const ORIGIN = 'https://panel.example'
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }

;(async () => {
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT)
  const browser = await chromium.launch({ executablePath: '/root/.cache/ms-playwright/chromium-1140/chrome-linux/chrome', args: ['--no-sandbox', '--disable-gpu'] })
  const ctx = await browser.newContext(DESK ? { viewport: { width: 1280, height: 800 }, deviceScaleFactor: Number(process.env.SCALE || 1) } : { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  let sale = DESK
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return route.continue()
    if (u.hostname === 'bloom-shop.mybrand.example') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: shop(sale) })
    if (u.origin !== ORIGIN) return route.abort()
    const f = path.join(__dirname, 'site', u.pathname.startsWith('/assets/') ? path.normalize(u.pathname) : 'index.html')
    return route.fulfill({ contentType: MIME[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) })
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror', e.message))
  await page.clock.install({ time: new Date('2026-12-31T10:00:00') })
  await page.addInitScript({ path: path.join(__dirname, 'mock.js') })
  if (DESK) await page.addInitScript(() => { try { sessionStorage.demoDeployed = 1 } catch { /* preview frame */ } })
  await page.goto(`${ORIGIN}/app/servers`)
  await page.clock.pauseAt(new Date('2026-12-31T10:01:00')) // from here time moves only through frame()
  await page.evaluate(() => document.fonts.ready)

  let n = 0, clock = 0
  const marks = {}
  const touch = { x: 330, y: 700, o: 0, s: 1 }
  const shot = async (name) => {
    await page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 92, caret: 'initial' })
  }
  // One video frame: advance timers, CSS animations and the touch dot by 1/30 s, then capture
  const frame = async (save = true) => {
    const next = Math.round(((n + 1) * 1000) / 30); const dt = save ? next - clock : 33; if (save) clock = next
    await page.clock.runFor(dt)
    await page.evaluate(([dt, t]) => {
      const seen = (window.__anim ||= new WeakMap())
      for (const a of document.getAnimations()) {
        const at = seen.has(a) ? seen.get(a) + dt : 0
        seen.set(a, at)
        a.pause()
        const end = a.effect.getComputedTiming().endTime
        if (at >= end) a.finish(); else a.currentTime = at
      }
      let d = document.getElementById('__touch')
      if (!d) {
        d = document.createElement('div'); d.id = '__touch'
        d.style.cssText = 'position:fixed;left:0;top:0;width:44px;height:44px;margin:-22px;border-radius:50%;background:rgba(52,98,238,.28);border:2px solid rgba(52,98,238,.9);box-shadow:0 4px 14px rgba(16,24,40,.25);pointer-events:none;z-index:2147483647'
        document.documentElement.appendChild(d)
      }
      d.style.transform = `translate(${t.x}px,${t.y}px) scale(${t.s})`; d.style.opacity = t.o
    }, [dt, touch])
    if (save && !DRY) await shot(String(n).padStart(4, '0'))
    n++
  }
  const hold = async (sec) => { for (let i = 0; i < Math.round(sec * 30); i++) await frame() }
  const mark = async (name) => { marks[name] = n; if (DRY) await shot(`${String(n).padStart(4, '0')}-${name}`) }
  const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2)
  const until = async (loc, max = 60) => {
    for (let i = 0; i < max; i++) { if (await loc.count()) return loc.first(); await frame() }
    await shot('FAILED'); throw new Error(`not found: ${loc}`)
  }
  const scrollTo = async (loc, sec = 0.5, block = 0.4) => {
    const [from, to] = await loc.evaluate((el, b) => [scrollY, Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, scrollY + el.getBoundingClientRect().top - innerHeight * b))], block)
    if (Math.abs(to - from) < 8) return
    const f = Math.round(sec * 30)
    for (let i = 1; i <= f; i++) { await page.evaluate((y) => window.scrollTo(0, y), from + (to - from) * ease(i / f)); await frame() }
  }
  const tap = async (loc, move = 0.36, scroll = true) => {
    loc = await until(loc)
    if (scroll) {
      const b = await loc.boundingBox()
      if (b.y < 70 || b.y + b.height > 690) await scrollTo(loc)
    }
    const b = await loc.boundingBox()
    const x = b.x + b.width / 2, y = b.y + b.height / 2, x0 = touch.x, y0 = touch.y, f = Math.round(move * 30)
    for (let i = 1; i <= f; i++) { const k = ease(i / f); touch.x = x0 + (x - x0) * k; touch.y = y0 + (y - y0) * k; touch.o = Math.min(1, touch.o + 0.2); await frame() }
    touch.s = 0.72; await frame(); await frame()
    await page.mouse.click(x, y)
    touch.s = 0.88; await frame(); touch.s = 1; await frame()
  }
  const hideTouch = () => { touch.o = 0 }
  const btn = (name, exact = false) => page.getByRole('button', { name, exact })

  // Settle before recording starts
  for (let i = 0; i < 40; i++) { await frame(false) } n = 0; clock = 0

  const finish = async () => {
    await mark('end')
    console.log('unmocked', await page.evaluate(() => window.__unmocked))
    fs.writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify(marks, null, 1))
    console.log(n, 'frames', JSON.stringify(marks))
    await browser.close()
  }

  if (DESK) {
    touch.x = 760; touch.y = 520
    await mark('servers')
    await hold(0.5)
    await tap(btn(/Production/))
    await until(page.getByText('booking-app', { exact: true }))
    hideTouch()
    await hold(0.2)
    await mark('hub')
    await hold(1.1)
    await tap(page.getByRole('button', { name: 'bloom-shop', exact: true }), 0.4)
    await until(page.getByText('AI Assistant', { exact: true }))
    hideTouch()
    for (let i = 0; i < 12; i++) { await frame(false); n--; await new Promise((r) => setTimeout(r, 50)) }
    clock = Math.round((n * 1000) / 30)
    hideTouch()
    await mark('studio')
    await hold(2.2)
    return finish()
  }

  await mark('servers')
  await hold(1.2)
  await tap(btn(/Production/))
  await mark('hub')
  await until(page.getByText('booking-app', { exact: true }))
  await hold(1.3)
  await tap(btn(/New project/))
  await mark('source')
  await until(page.getByText('mybrand/bloom-shop'))
  await hold(0.6)
  await tap(page.getByText('mybrand/bloom-shop'))
  await until(page.getByText('Node SSR app', { exact: false }))
  hideTouch()
  await scrollTo(page.getByText('Node SSR app', { exact: false }).first(), 0.5, 0.45)
  await mark('detected')
  await hold(0.7)
  await tap(btn(/^Continue/))
  await mark('domain')
  await page.evaluate(() => window.scrollTo(0, 0))
  await until(page.getByText('This address is free', { exact: false }))
  await hold(0.6)
  await tap(btn(/^Continue/), 0.3)
  await page.evaluate(() => window.scrollTo(0, 0))
  await mark('database')
  await hold(0.3)
  await tap(btn(/new.*database|create/i), 0.3)
  await hold(0.2)
  await tap(btn(/^Continue/), 0.3)
  await page.evaluate(() => window.scrollTo(0, 0))
  await mark('launch')
  await hold(0.3)
  await tap(page.locator('main').getByRole('button', { name: 'Deploy', exact: true }), 0.35)
  await until(page.getByText('Deploying bloom-shop'))
  await page.evaluate(() => window.scrollTo(0, 0))
  hideTouch()
  await mark('progress')
  await until(page.getByText('bloom-shop is live'), 200)
  await mark('live')
  await hold(1.4)

  await tap(btn('Done', true), 0.35)
  await page.goto(`${ORIGIN}/app/hub/projects`)
  for (let i = 0; i < 30; i++) { await frame(false); n--; await new Promise((r) => setTimeout(r, 20)) }
  clock = Math.round((n * 1000) / 30)
  await mark('hub2')
  await until(page.getByText('booking-app', { exact: true }))
  await page.evaluate(() => window.scrollTo(0, 0))
  await tap(page.getByRole('button', { name: 'bloom-shop', exact: true }), 0.35)
  await until(page.locator('button[title="Open AI Assistant"]'))
  // Give the preview website real time to load before showing the studio
  for (let i = 0; i < 12; i++) { await frame(false); n--; await new Promise((r) => setTimeout(r, 50)) }
  clock = Math.round((n * 1000) / 30)
  await mark('studio')
  await hold(0.6)
  await tap(page.locator('button[title="Open AI Assistant"]'), 0.35, false)
  await hold(0.35)
  await mark('agent')
  const box = page.locator('textarea')
  await tap(box, 0.25, false)
  hideTouch()
  for (const ch of 'Add a New Year sale banner, 20% off') { await page.keyboard.type(ch); await frame() }
  await hold(0.15)
  await tap(page.locator('button[title="Send"]'), 0.2, false)
  hideTouch()
  await mark('working')
  sale = true
  await until(page.getByText('2 files changed'), 160)
  await mark('done')
  await hold(1.0)
  await tap(page.locator('button[title="Hide AI Assistant"]'), 0.3, false)
  hideTouch()
  await hold(0.3)
  await mark('result')
  await hold(1.8)
  await finish()
})().catch((e) => { console.error(e); process.exit(1) })
