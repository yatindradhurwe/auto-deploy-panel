import assert from 'assert'
import crypto from 'crypto'
import fs from 'fs'
import net from 'net'
import os from 'os'
import path from 'path'
import express from 'express'

// Plan purchases against a stand-in Razorpay, and invitation emails against a stand-in SMTP server. Throwaway database.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-billing-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.env.AUTODEPLOY_INTEGRATIONS_PATH = path.join(TMP, 'integrations.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))

const mails = []
const smtp = net.createServer((s) => {
  let data = null
  s.write('220 test ESMTP\r\n')
  s.on('error', () => {})
  s.on('data', (buf) => {
    if (data !== null) {
      data += buf
      if (data.endsWith('\r\n.\r\n')) { mails.push(data); data = null; s.write('250 OK\r\n') }
      return
    }
    for (const line of String(buf).split('\r\n').filter(Boolean)) {
      if (/^DATA/i.test(line)) { data = ''; s.write('354 go\r\n') } else if (/^QUIT/i.test(line)) s.end('221 bye\r\n')
      else s.write('250 OK\r\n')
    }
  })
})
await new Promise((r) => smtp.listen(0, '127.0.0.1', r))
const settings = (email = {}) => fs.writeFileSync(process.env.AUTODEPLOY_INTEGRATIONS_PATH, JSON.stringify({
  razorpay: { enabled: true, keyId: 'rzp_test_12345678', keySecret: 'sek', webhookSecret: '', currency: 'INR' },
  email: { enabled: true, host: '127.0.0.1', port: smtp.address().port, secure: false, user: '', pass: '', fromEmail: 'panel@example.com', ...email }
}))
settings()

const { readDb, writeDb, saveSubscription } = await import('../services/db.service.js')
const { signSessionToken } = await import('../middleware/auth.middleware.js')
const { reconcilePayments } = await import('../services/payments.service.js')
const { sweepSubscriptions } = await import('../services/subscription.service.js')
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const db = readDb()
db.users.boss = { id: 'boss', email: 'boss@example.com', fullName: 'Boss', status: 'active', isVerified: true, organizationId: 'org-t' }
db.organizations['org-t'] = { id: 'org-t', name: 'Team <T>', ownerId: 'boss', status: 'active', planId: 'FREE' }
db.organizationMembers.push({ id: 'm1', organizationId: 'org-t', userId: 'boss', role: 'OWNER' })
db.subscriptions['org-t'] = { id: 'sub-t', organizationId: 'org-t', planId: 'FREE', status: 'active' }
writeDb(db)

// Stand-in Razorpay
const gateway = { n: 0, payments: {}, captures: 0, down: false }
const realFetch = globalThis.fetch
globalThis.fetch = async (url, opts = {}) => {
  if (!String(url).startsWith('https://api.razorpay.com/v1')) return realFetch(url, opts)
  if (gateway.down) throw new Error('network down')
  const p = String(url).slice('https://api.razorpay.com/v1'.length)
  const body = opts.body ? JSON.parse(opts.body) : {}
  const reply = (d) => new Response(JSON.stringify(d), { status: 200 })
  if (p === '/orders') return reply({ id: `order_${++gateway.n}`, ...body })
  const list = p.match(/^\/orders\/(.+)\/payments$/)
  if (list) return reply({ items: gateway.payments[list[1]] || [] })
  const cap = p.match(/^\/payments\/(.+)\/capture$/)
  const payment = Object.values(gateway.payments).flat().find((x) => x.id === cap[1])
  gateway.captures++
  payment.status = 'captured'
  return reply(payment)
}
const pay = (checkout, status = 'captured', amount = checkout.amount) => {
  const p = { id: `pay_${checkout.order_id}`, amount, currency: 'INR', status }
  gateway.payments[checkout.order_id] = [p]
  return { razorpay_order_id: checkout.order_id, razorpay_payment_id: p.id, razorpay_signature: crypto.createHmac('sha256', 'sek').update(`${checkout.order_id}|${p.id}`).digest('hex') }
}

const app = express()
app.use(express.json())
app.use('/api/billing', (await import('../routes/billing.routes.js')).default)
app.use('/api/team', (await import('../routes/team.routes.js')).default)
const web = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)) })
const token = signSessionToken(db.users.boss, { organizationId: 'org-t', req: { headers: {}, ip: '127.0.0.1' } })
const post = async (url, body) => {
  const res = await realFetch(`http://127.0.0.1:${web.address().port}/api${url}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { status: res.status, ...(await res.json()) }
}
const sub = () => readDb().subscriptions['org-t']
const days = () => Math.round((new Date(sub().currentPeriodEnd) - Date.now()) / 86400000)
const buy = async (planId) => (await post('/billing/checkout', { planId })).checkout
const later = () => ({ now: Date.now() + 5 * 60000 })

await test('a verified payment activates the plan once; a forged one does not', async () => {
  const checkout = await buy('STARTER')
  const response = pay(checkout)
  assert.strictEqual((await post('/billing/checkout/verify', { ...response, razorpay_signature: 'x' })).status, 400)
  assert.strictEqual(sub().planId, 'FREE')
  assert.strictEqual((await post('/billing/checkout/verify', response)).status, 200)
  assert.deepStrictEqual([sub().planId, sub().status, days()], ['STARTER', 'active', 30])
  await post('/billing/checkout/verify', response)
  assert.strictEqual(days(), 30, 'confirming twice adds nothing')
})

await test('renewing adds a month, and an approved payment is captured', async () => {
  assert.strictEqual((await post('/billing/checkout/verify', pay(await buy('STARTER'), 'authorized'))).status, 200)
  assert.deepStrictEqual([gateway.captures, days()], [1, 60])
})

await test('a payment is applied when the browser never comes back', async () => {
  const checkout = await buy('PROFESSIONAL')
  assert.strictEqual(await reconcilePayments(later()), 0, 'unpaid order')
  pay(checkout, 'captured', 100)
  assert.strictEqual(await reconcilePayments(later()), 0, 'wrong amount')
  pay(checkout)
  assert.strictEqual(await reconcilePayments(), 0, 'still in Checkout')
  assert.strictEqual(await reconcilePayments(later()), 1)
  assert.strictEqual(sub().planId, 'PROFESSIONAL')
  assert.strictEqual(await reconcilePayments(later()), 0)
})

await test('when Razorpay is unreachable the purchase is finished later', async () => {
  const response = pay(await buy('PROFESSIONAL'))
  gateway.down = true
  const r = await post('/billing/checkout/verify', response)
  gateway.down = false
  assert.ok(r.status === 200 && /automatically/.test(r.message), r.message)
  assert.strictEqual(days(), 30)
  await reconcilePayments(later())
  assert.strictEqual(days(), 60)
})

await test('moving to the free plan keeps the paid days', async () => {
  assert.strictEqual((await post('/billing/checkout', { planId: 'FREE' })).requiresPayment, false)
  assert.deepStrictEqual([sub().planId, sub().cancelAtPeriodEnd, days()], ['PROFESSIONAL', true, 60])
  sweepSubscriptions({ now: Date.now() + 61 * 86400000 })
  assert.strictEqual(sub().status, 'canceled')
  await post('/billing/checkout', { planId: 'FREE' })
  assert.deepStrictEqual([sub().planId, sub().status], ['FREE', 'active'])
})

await test('a cheaper plan starts when the paid one ends', async () => {
  const DAY = 86400000
  const summary = async () => (await realFetch(`http://127.0.0.1:${web.address().port}/api/billing/summary`, { headers: { Authorization: `Bearer ${token}` } })).json()
  const buyNow = async (planId) => post('/billing/checkout/verify', pay(await buy(planId)))
  await buyNow('PROFESSIONAL')
  const response = pay(await buy('STARTER'))
  const first = await post('/billing/checkout/verify', response)
  assert.match(first.message, /Starter plan is paid and starts on/)
  assert.strictEqual((await post('/billing/checkout/verify', response)).message, first.message, 'confirming twice queues once')
  assert.deepStrictEqual([sub().planId, days(), sub().nextPlans.length], ['PROFESSIONAL', 30, 1])

  // Renewing the current plan moves the waiting one back; a second month of it is added after the first
  await buyNow('PROFESSIONAL')
  await buyNow('STARTER')
  const s = (await summary()).subscription
  assert.deepStrictEqual(s.upcoming.map((u) => [u.planId, Math.round((new Date(u.startsAt) - Date.now()) / DAY)]), [['STARTER', 60], ['STARTER', 90]])
  assert.strictEqual(Math.round((new Date(s.paidUntil) - Date.now()) / DAY), 120)

  const { listSubscriptionsForAdmin } = await import('../services/admin.service.js')
  assert.strictEqual(listSubscriptionsForAdmin().find((x) => x.organizationId === 'org-t').paidUntil, new Date(s.paidUntil).getTime())

  // Moving to free afterwards still uses up everything that is paid
  assert.strictEqual((await post('/billing/checkout', { planId: 'FREE' })).message.includes(s.paidUntil.slice(0, 10)), true)

  // Period over, hourly sweep not run yet: limits and later writes already use the next plan
  const d = readDb()
  d.subscriptions['org-t'].currentPeriodEnd = new Date(Date.now() - 1000).toISOString()
  writeDb(d)
  const now = await summary()
  assert.deepStrictEqual([now.plan.id, now.subscription.status, now.subscription.daysLeft], ['STARTER', 'active', 30])
  sweepSubscriptions()
  assert.deepStrictEqual([sub().planId, sub().status, days(), sub().nextPlans.length, readDb().organizations['org-t'].planId], ['STARTER', 'active', 30, 1, 'STARTER'])
  sweepSubscriptions({ now: Date.now() + 45 * DAY })
  assert.deepStrictEqual([sub().status, days(), sub().nextPlans.length], ['active', 60, 0])
  sweepSubscriptions({ now: Date.now() + 61 * DAY })
  assert.strictEqual(sub().status, 'canceled')
})

await test('an upgrade starts at once and a canceled subscription starts nothing', async () => {
  const paid = async (planId) => post('/billing/checkout/verify', pay(await buy(planId)))
  await paid('PROFESSIONAL')
  await paid('STARTER')
  await paid('BUSINESS')
  assert.deepStrictEqual([sub().planId, days(), sub().nextPlans.length], ['BUSINESS', 30, 1], 'the waiting plan is kept')
  saveSubscription('org-t', { status: 'canceled', currentPeriodEnd: new Date(Date.now() - 1000).toISOString() })
  sweepSubscriptions()
  assert.deepStrictEqual([sub().planId, sub().status], ['BUSINESS', 'canceled'])
  saveSubscription('org-t', { nextPlans: [] })
})

await test('an invitation is emailed, and the inviter is told when it is not', async () => {
  saveSubscription('org-t', { planId: 'BUSINESS', status: 'active', currentPeriodEnd: new Date(Date.now() + 9e8).toISOString() })
  const ok = await post('/team/invite', { email: 'New@example.com', role: 'DEVELOPER' })
  // Payment receipts land here too
  const invites = mails.filter((m) => m.includes('To: new@example.com'))
  assert.deepStrictEqual([ok.status, ok.emailSent, invites.length], [200, true, 1], JSON.stringify(ok))
  assert.ok(invites[0].includes(ok.tempPassword) && invites[0].includes('/login'))
  assert.ok(invites[0].includes('Team &lt;T&gt;'), 'names are escaped')
  settings({ enabled: false })
  const off = await post('/team/invite', { email: 'two@example.com', role: 'VIEWER' })
  assert.deepStrictEqual([off.status, off.emailSent, !!off.tempPassword], [200, false, true])
  settings({ port: 1 })
  assert.strictEqual((await post('/team/invite', { email: 'three@example.com', role: 'VIEWER' })).emailSent, false)
  assert.strictEqual((await post('/team/invite', { email: 'a@b.com, c@d.com', role: 'VIEWER' })).status, 400)
})

web.close()
smtp.close()
