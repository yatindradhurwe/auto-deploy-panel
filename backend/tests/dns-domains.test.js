import assert from 'assert'
import dns from 'dns'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Only domains that work are offered. Fake provider API and DNS; throwaway settings file.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-dns-test-'))
process.env.AUTODEPLOY_DNS_PROVIDERS_PATH = path.join(TMP, 'dns.json')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))

const dnsAnswers = { 'lapsed.in': 'ENOTFOUND', 'slow.com': 'ETIMEOUT' }
dns.promises.Resolver.prototype.resolveNs = async (d) => { if (dnsAnswers[d]) throw Object.assign(new Error(d), { code: dnsAnswers[d] }); return ['ns1.example.net'] }
let portfolio = [], down = false, listed = 0
const zoneStatus = { 'foreign.in': 403, 'busy.com': 429 }
globalThis.fetch = async (url) => {
  if (down) throw new Error('offline')
  if (url.endsWith('/portfolio')) { listed++; return new Response(JSON.stringify(portfolio)) }
  if (url.endsWith('/zones/good.com')) return new Response(JSON.stringify([{ name: 'shop', type: 'A', records: [{ content: '192.0.2.1' }] }]))
  return new Response('[]', { status: zoneStatus[url.split('/').pop()] || 200 })
}
const p = await import('../services/dns-provider.service.js')
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }
const row = (domain, status = 'active', expires_at = '2999-01-01T00:00:00Z') => ({ domain, status, expires_at })
const age = () => { const f = process.env.AUTODEPLOY_DNS_PROVIDERS_PATH; const all = JSON.parse(fs.readFileSync(f)); delete all.o.zonesAt; fs.writeFileSync(f, JSON.stringify(all)) }

await test('lapsed, expired, inactive and foreign domains are left out; a failed check is not proof', async () => {
  portfolio = [row('lapsed.in', 'active', null), row('Good.com'), row('old.com', 'active', '2020-01-01T00:00:00Z'), row('off.com', 'expired'), row('foreign.in'), row('slow.com'), row('busy.com')]
  const c = await p.connect('o', { provider: 'hostinger', token: 'x'.repeat(30) }, 'u')
  assert.deepStrictEqual(c.zones, ['good.com', 'slow.com', 'busy.com'])
  const why = Object.fromEntries(c.hidden.map(h => [h.domain, h.reason]))
  assert.deepStrictEqual(Object.keys(why).sort(), ['foreign.in', 'lapsed.in', 'off.com', 'old.com'])
  assert.match(why['foreign.in'], /does not let this account/)
})

await test('the list refreshes by itself when it is old, and survives an outage', async () => {
  portfolio.push(row('new.com'))
  listed = 0
  assert.ok(!(await p.currentConnection('o')).zones.includes('new.com'))
  assert.strictEqual(listed, 0, 'a recent list is not read again')
  age()
  const saved = p.savedConnection('o')
  assert.ok(saved.stale && saved.zones.includes('good.com') && !JSON.stringify(saved).includes('x'.repeat(30)))
  assert.strictEqual(listed, 0, 'the saved list does not wait for the provider')
  const [a, b] = await Promise.all([p.currentConnection('o'), p.currentConnection('o')])
  assert.ok(a.zones.includes('new.com') && b.zones.includes('new.com'))
  assert.strictEqual(listed, 1, 'one read for simultaneous requests')
  assert.strictEqual(p.savedConnection('o').stale, false)
  age(); down = true
  const kept = await p.currentConnection('o')
  assert.ok(kept.zones.includes('new.com') && /Could not reach/.test(kept.refreshError))
  assert.strictEqual((await p.currentConnection('nobody')).connected, false)
})

await test('a domain used by a server the caller was not given cannot be taken over', async () => {
  down = false
  const point = (opts) => p.pointHost('o', 'shop.good.com', '192.0.2.2', opts)
  await assert.rejects(point({ replace: true, protectedIps: ['192.0.2.1'] }), { status: 403 })
  await assert.rejects(point({}), { status: 409 })
  assert.strictEqual((await point({ replace: true })).action, 'updated')
})

process.exit(0)
