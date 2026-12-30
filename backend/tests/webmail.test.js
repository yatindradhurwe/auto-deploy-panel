import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Message list, stars and read state on a throwaway mail folder and database.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-webmail-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
process.env.AUTODEPLOY_VMAIL_ROOT = path.join(TMP, 'vmail')
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const { readDb, writeDb } = await import('../services/db.service.js')
const mail = await import('../services/mail.service.js')
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }

const db = readDb()
db.emailAccounts = [{ id: 'a1', email: 'me@shop.invalid', username: 'me', domain: 'shop.invalid', organizationId: 'org-w', status: 'active' }]
writeDb(db)
const inbox = path.join(TMP, 'vmail', 'shop.invalid', 'me')
fs.mkdirSync(path.join(inbox, 'new'), { recursive: true })
fs.mkdirSync(path.join(inbox, 'cur'))
const put = (id, subject, body, headers = '') => fs.writeFileSync(path.join(inbox, 'new', id), `From: "Asha" <asha@example.invalid>\r\nTo: me@shop.invalid\r\nSubject: ${subject}\r\nDate: Wed, 30 Dec 2026 10:00:00 +0000\r\n${headers}\r\n${body}`)
put('1.plain', 'Order', 'Hello,\r\n\r\nyour   order is ready https://example.invalid/track/1 today.')
put('2.html', 'Styled', '<html><style>p{color:red}</style><p>Big <b>sale</b></p></html>', 'Content-Type: text/html\r\n')
put('3.files', 'With file', '--b\r\nContent-Type: text/plain\r\n\r\nSee attached\r\n--b\r\nContent-Type: application/pdf; name="a.pdf"\r\nContent-Disposition: attachment; filename="a.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n' + 'QUJD'.repeat(40000) + '\r\n--b--', 'Content-Type: multipart/mixed; boundary=b\r\n')
const list = async (opts) => Object.fromEntries((await mail.listMessages('me@shop.invalid', opts, 'org-w')).messages.map((m) => [m.id, m]))
const mark = (id, state) => mail.markMessage('me@shop.invalid', 'inbox', id, state, 'org-w')

await test('the list shows the start of each message and which ones have attachments', async () => {
  const l = await list()
  assert.strictEqual(l['1.plain'].snippet, 'Hello, your order is ready today.')
  assert.strictEqual(l['2.html'].snippet, 'Big sale')
  assert.deepStrictEqual([l['3.files'].snippet, l['3.files'].hasAttachments, l['1.plain'].hasAttachments], ['See attached', true, false])
  assert.strictEqual((await list({ search: 'styled' }))['2.html'].snippet, 'Big sale')
  assert.strictEqual(l['1.plain'].read, false, 'listing does not mark messages read')
})

await test('a star and the read state change independently', async () => {
  const state = async () => { const m = (await list())['1.plain']; return [m.flagged, m.read] }
  await mark('1.plain', { flagged: true })
  assert.deepStrictEqual(await state(), [true, false])
  assert.strictEqual((await mail.getMessage('me@shop.invalid', 'inbox', '1.plain', 'org-w')).flagged, true)
  assert.deepStrictEqual(await state(), [true, true])
  await mark('1.plain', { flagged: false })
  assert.deepStrictEqual(await state(), [false, true])
  await mark('1.plain', { read: false })
  assert.deepStrictEqual(await state(), [false, false])
  await mark('1.plain', {})
  assert.deepStrictEqual(await state(), [false, true])
})

process.exit(0)
