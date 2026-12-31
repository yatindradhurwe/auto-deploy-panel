import crypto from 'crypto'
import { getIntegrations } from './integrations.service.js'
import { readDb, writeDb, getAllPlans, getSubscriptionByOrgId, saveSubscription, recordAuditLog, getUserById } from './db.service.js'
import { getPack, creditPack } from './ai-credits.service.js'
import { notifyUser } from './notify.service.js'
import { paidUntil } from './subscription.service.js'

/**
 * Razorpay payments for plan upgrades and AI token packs.
 *
 * 1. createCheckout() prices the item on the server and creates a Razorpay order (or applies a
 *    free item directly). The browser opens Razorpay Checkout with that order.
 * 2. verifyCheckout() checks the signature Checkout returns and fulfills the order.
 * 3. handleWebhook() (order.paid / payment.captured) and reconcilePayments(), which asks Razorpay
 *    about open orders, are the backup paths if the browser never comes back. The second one works
 *    without a webhook. Fulfillment is idempotent: an order is fulfilled once.
 */

const httpError = (status, message) => Object.assign(new Error(message), { status })
const MAX_PAYMENTS = 5000

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''))
  const y = Buffer.from(String(b || ''))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex')

export function getPaymentConfig() {
  const r = getIntegrations().razorpay
  return { enabled: !!(r.enabled && r.keyId && r.keySecret), currency: r.currency || 'INR', keyId: r.keyId, businessName: r.businessName }
}

async function razorpay(method, path, body) {
  const r = getIntegrations().razorpay
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${r.keyId}:${r.keySecret}`).toString('base64')}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw httpError(res.status === 401 ? 400 : 502, `Razorpay: ${data?.error?.description || `request failed (${res.status})`}`)
  return data
}

/** Checks the stored keys against Razorpay (super admin "Test connection"). */
export async function testRazorpay() {
  const r = getIntegrations().razorpay
  if (!r.keyId || !r.keySecret) throw httpError(400, 'Enter the Key ID and Key Secret first.')
  await razorpay('GET', '/orders?count=1')
  return { message: `Connected to Razorpay (${r.keyId.startsWith('rzp_live_') ? 'live' : 'test'} mode).` }
}

function describeItem(kind, itemId) {
  if (kind === 'plan') {
    const plan = getAllPlans()[itemId]
    if (!plan || plan.isPublic === false) throw httpError(400, `Invalid plan '${itemId}'.`)
    return { price: Number(plan.priceMonthly) || 0, description: `${plan.name} plan — 1 month`, itemName: plan.name }
  }
  if (kind === 'tokens') {
    const pack = getPack(itemId)
    return { price: Number(pack.price) || 0, description: `${pack.name} — ${pack.tokens.toLocaleString()} AI tokens`, itemName: pack.name, tokens: pack.tokens }
  }
  throw httpError(400, 'Unknown purchase type.')
}

function savePayment(record) {
  const db = readDb()
  db.payments ||= {}
  db.payments[record.orderId] = record
  const ids = Object.keys(db.payments)
  if (ids.length > MAX_PAYMENTS) {
    ids.sort((a, b) => (db.payments[a].createdAt || '').localeCompare(db.payments[b].createdAt || ''))
    for (const id of ids.slice(0, ids.length - MAX_PAYMENTS)) delete db.payments[id]
  }
  writeDb(db)
}

const planPrice = (planId) => Number(getAllPlans()[planId]?.priceMonthly) || 0

/** Applies a purchase. Returns the start date when the plan has to wait for the current one to end. */
function applyItem(record) {
  if (record.kind === 'plan') {
    // A cheaper plan starts when what is already paid for runs out, so no paid days are lost
    const running = record.amount > 0 && runningPaidPlan(record.organizationId)
    if (running && running.planId !== record.itemId && planPrice(record.itemId) < planPrice(running.planId)) {
      const startsAt = new Date(paidUntil(running)).toISOString()
      saveSubscription(record.organizationId, {
        nextPlans: [...(running.nextPlans || []), { planId: record.itemId, days: 30, orderId: record.orderId }],
        cancelAtPeriodEnd: false
      })
      return startsAt
    }
    // Renewing the same plan before it runs out adds a month to the current period instead of
    // restarting it, so the days already paid for aren't lost
    const current = getSubscriptionByOrgId(record.organizationId)
    const currentEnd = new Date(current?.currentPeriodEnd || 0).getTime()
    const renewing = current && current.planId === record.itemId && currentEnd > Date.now()
    saveSubscription(record.organizationId, {
      planId: record.itemId,
      status: 'active',
      currentPeriodStart: renewing ? current.currentPeriodStart : new Date().toISOString(),
      currentPeriodEnd: new Date((renewing ? currentEnd : Date.now()) + 30 * 86400000).toISOString(),
      cancelAtPeriodEnd: false,
      endedAt: null
    })
  } else {
    // Credit what was paid for, even if the pack was edited after the order was created
    const pack = { id: record.itemId, name: record.itemName, tokens: record.tokens, price: record.amount / 100 }
    creditPack(record.organizationId, pack, record.userId, record.paymentId ? { paymentId: record.paymentId, orderId: record.orderId, currency: record.currency } : {})
  }
}

/**
 * Marks an order paid and applies it, exactly once. Synchronous from the status check to the
 * write, so the browser callback and the webhook can't both fulfill it.
 */
function fulfill(orderId, { paymentId, source }) {
  const db = readDb()
  let record = (db.payments || {})[orderId]
  if (!record) throw httpError(404, 'Order not found.')
  if (record.status === 'paid') return { record, alreadyPaid: true }
  record.status = 'paid'
  record.paymentId = paymentId
  record.paidAt = new Date().toISOString()
  record.fulfilledBy = source
  writeDb(db)
  const startsAt = applyItem(record)
  if (startsAt) {
    record = { ...record, startsAt }
    savePayment(record)
  }
  recordAuditLog({
    organizationId: record.organizationId,
    userId: record.userId,
    action: record.kind === 'plan' ? (startsAt ? 'SUBSCRIPTION_PLAN_SCHEDULED' : 'SUBSCRIPTION_UPGRADED') : 'AI_TOKENS_PURCHASED',
    resourceType: record.kind === 'plan' ? 'subscription' : 'ai-tokens',
    resourceId: record.itemId,
    details: { orderId, paymentId, amount: record.amount / 100, currency: record.currency, via: source, ...(startsAt ? { startsAt } : {}) }
  })
  const amount = new Intl.NumberFormat(record.currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: record.currency }).format(record.amount / 100)
  notifyUser(record.userId, 'paymentReceipt', {
    subject: 'Payment received',
    text: `Thank you! We received ${amount} for ${record.description}.${startsAt ? ` It starts on ${startsAt.slice(0, 10)}, when your current plan ends.` : ''}\nPayment ID: ${paymentId}\nOrder ID: ${orderId}`
  })
  return { record, alreadyPaid: false }
}

function resultMessage(record) {
  if (record.startsAt) return `Your ${record.itemName} plan is paid and starts on ${record.startsAt.slice(0, 10)}. Your current plan stays active until then.`
  return record.kind === 'plan'
    ? `Your subscription is now on the ${record.itemName} plan.`
    : `${Number(record.tokens).toLocaleString()} AI tokens added to your organization.`
}

/**
 * Asks Razorpay whether an order was paid and fulfills it if so. A payment that was approved but not
 * yet captured is captured first: otherwise Razorpay refunds it later while the plan stays active.
 * Returns the paid record, or null when there is no matching payment.
 */
async function settleOrder(record, source) {
  const find = async () => {
    const { items = [] } = await razorpay('GET', `/orders/${encodeURIComponent(record.orderId)}/payments`)
    const matching = items.filter((p) => p.amount === record.amount && p.currency === record.currency)
    return matching.find((p) => p.status === 'captured') || matching.find((p) => p.status === 'authorized')
  }
  let payment = await find()
  if (!payment) return null
  if (payment.status === 'authorized') {
    try {
      payment = await razorpay('POST', `/payments/${encodeURIComponent(payment.id)}/capture`, { amount: record.amount, currency: record.currency })
    } catch (err) {
      payment = await find() // captured in the meantime by the webhook or Razorpay itself?
      if (payment?.status !== 'captured') throw err
    }
  }
  if (payment.status !== 'captured') return null
  return fulfill(record.orderId, { paymentId: payment.id, source }).record
}

const RECONCILE_FROM = 2 * 60000 // younger orders are still in Checkout
const RECONCILE_UNTIL = 3 * 86400000

/** Applies recent orders that were paid without the browser or a webhook telling us. */
export async function reconcilePayments({ now = Date.now() } = {}) {
  const r = getIntegrations().razorpay
  if (!r.keyId || !r.keySecret) return 0
  const open = Object.values(readDb().payments || {}).filter((p) => {
    const age = now - new Date(p.createdAt).getTime()
    return p.gateway === 'razorpay' && p.status !== 'paid' && age >= RECONCILE_FROM && age <= RECONCILE_UNTIL
  })
  let applied = 0
  for (const record of open) {
    try {
      if (await settleOrder(record, 'reconcile')) applied++
    } catch (err) {
      console.error(`[RAZORPAY] Could not check order ${record.orderId}: ${err.message}`)
    }
  }
  return applied
}

let reconcileTimer = null

/** Checks open orders now and then every 5 minutes. */
export function initPaymentReconciler() {
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      const n = await reconcilePayments()
      if (n) console.log(`[RAZORPAY] ${n} paid order(s) applied`)
    } catch (err) {
      console.error('[RAZORPAY] reconcile failed:', err.message)
    } finally {
      running = false
    }
  }
  run()
  clearInterval(reconcileTimer)
  reconcileTimer = setInterval(run, 5 * 60000)
  reconcileTimer.unref?.()
}

/** A paid plan with time left, or null. */
function runningPaidPlan(organizationId) {
  const sub = getSubscriptionByOrgId(organizationId)
  if (!['active', 'trialing'].includes(sub.status) || !(planPrice(sub.planId) > 0)) return null
  return new Date(sub.currentPeriodEnd || 0).getTime() > Date.now() ? sub : null
}

/**
 * Starts a purchase. Free items are applied immediately; paid items need Razorpay enabled.
 */
export async function createCheckout({ organizationId, user, kind, itemId }) {
  const item = describeItem(kind, String(itemId || ''))
  const base = { organizationId, userId: user.id, kind, itemId: String(itemId), itemName: item.itemName, description: item.description, tokens: item.tokens || null, createdAt: new Date().toISOString() }

  if (item.price <= 0) {
    // Moving to a free plan must not throw away days that are already paid for
    const paid = kind === 'plan' && runningPaidPlan(organizationId)
    if (paid) {
      saveSubscription(organizationId, { cancelAtPeriodEnd: true })
      recordAuditLog({ organizationId, userId: user.id, action: 'SUBSCRIPTION_CANCELLED', resourceType: 'subscription', resourceId: organizationId, details: { movingTo: itemId } })
      return { requiresPayment: false, message: `What you have paid for stays active until ${new Date(paidUntil(paid)).toISOString().slice(0, 10)}. After that, Free plan limits apply.` }
    }
    const orderId = `free_${crypto.randomBytes(8).toString('hex')}`
    savePayment({ ...base, orderId, amount: 0, currency: getPaymentConfig().currency, status: 'created', gateway: 'none' })
    const { record } = fulfill(orderId, { paymentId: null, source: 'free' })
    return { requiresPayment: false, message: resultMessage(record) }
  }

  const cfg = getPaymentConfig()
  if (!cfg.enabled) throw httpError(503, 'Online payments are not set up yet. Please contact support to upgrade.')
  const amount = Math.round(item.price * 100)
  if (amount < 100) throw httpError(400, 'The amount is below the payment gateway minimum.')

  const order = await razorpay('POST', '/orders', {
    amount,
    currency: cfg.currency,
    receipt: `rcpt_${crypto.randomBytes(6).toString('hex')}`,
    notes: { organizationId, userId: user.id, kind, itemId: String(itemId) }
  })
  savePayment({ ...base, orderId: order.id, amount, currency: cfg.currency, status: 'created', gateway: 'razorpay' })
  const u = getUserById(user.id) || {}
  return {
    requiresPayment: true,
    checkout: {
      key: cfg.keyId,
      order_id: order.id,
      amount,
      currency: cfg.currency,
      name: cfg.businessName || 'AutoDeploy',
      description: item.description,
      prefill: { name: u.fullName || '', email: u.email || '', contact: u.phone || '' },
      notes: { organizationId }
    }
  }
}

/** Called by the browser after Razorpay Checkout succeeds. */
export async function verifyCheckout({ organizationId, orderId, paymentId, signature }) {
  const r = getIntegrations().razorpay
  if (!orderId || !paymentId || !signature) throw httpError(400, 'Missing payment details.')
  const record = (readDb().payments || {})[orderId]
  if (!record || record.organizationId !== organizationId) throw httpError(404, 'Order not found.')
  if (!safeEqual(hmac(r.keySecret, `${orderId}|${paymentId}`), signature)) throw httpError(400, 'Payment signature is invalid.')
  if (record.status === 'paid') return { message: resultMessage(record) }
  let done = null
  try {
    done = await settleOrder(record, 'checkout')
  } catch (err) {
    console.error(`[RAZORPAY] Could not confirm order ${orderId}: ${err.message}`)
  }
  // The customer has paid at this point; reconcilePayments() finishes the order
  return { message: done ? resultMessage(done) : 'We received your payment and are waiting for the bank to confirm it. Your purchase is applied automatically within a few minutes.' }
}

/** Razorpay webhook: verifies X-Razorpay-Signature over the raw body. */
export function handleWebhook(rawBody, signature) {
  const r = getIntegrations().razorpay
  if (!r.webhookSecret) throw httpError(503, 'Webhook secret not configured.')
  if (!safeEqual(hmac(r.webhookSecret, rawBody || ''), signature)) throw httpError(400, 'Invalid signature.')
  const event = JSON.parse(String(rawBody))
  const payment = event.payload?.payment?.entity
  const orderId = event.payload?.order?.entity?.id || payment?.order_id
  if (!orderId) return { ignored: true }
  const record = (readDb().payments || {})[orderId]
  if (!record) return { ignored: true }

  if (event.event === 'order.paid' || event.event === 'payment.captured') {
    if (payment && (payment.amount !== record.amount || payment.currency !== record.currency)) {
      console.error(`[RAZORPAY] Amount mismatch on ${orderId}: got ${payment.amount} ${payment.currency}, expected ${record.amount} ${record.currency}`)
      return { ignored: true }
    }
    fulfill(orderId, { paymentId: payment?.id || null, source: 'webhook' })
  } else if (event.event === 'payment.failed' && record.status !== 'paid') {
    const db = readDb()
    db.payments[orderId].status = 'failed'
    db.payments[orderId].failureReason = payment?.error_description || null
    writeDb(db)
  }
  return { ok: true }
}

export function listPayments({ organizationId = null, limit = 200 } = {}) {
  const db = readDb()
  const orgs = db.organizations || {}
  return Object.values(db.payments || {})
    .filter((p) => !organizationId || p.organizationId === organizationId)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, limit)
    .map((p) => ({ ...p, organizationName: orgs[p.organizationId]?.name || p.organizationId }))
}
