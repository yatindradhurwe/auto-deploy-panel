import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Branch detection for the deploy form. A fake `git` on PATH records its arguments; no network.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-branches-test-'))
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }))
const log = path.join(TMP, 'args')
fs.writeFileSync(path.join(TMP, 'git'), `#!/bin/sh
printf '%s\\n' "$@" > '${log}'
case "$*" in *private*) echo "fatal: repository 'https://github.com/u/private/' not found" >&2; exit 128;; esac
printf 'ref: refs/heads/master\\tHEAD\\naaa\\tHEAD\\nbbb\\trefs/heads/dev/new\\naaa\\trefs/heads/master\\n'
`, { mode: 0o755 })
process.env.PATH = `${TMP}:${process.env.PATH}`

const { parseGitUrl, validateGitUrl, listGitBranches } = await import('../services/upload.service.js')
const test = async (name, fn) => { await fn(); console.log(`ok - ${name}`) }
const args = () => fs.readFileSync(log, 'utf8').split('\n')

await test('pasted forms of a GitHub address become its clone URL', () => {
  const want = 'https://github.com/u/my.repo'
  for (const s of ['u/my.repo', 'github.com/u/my.repo', 'www.github.com/u/my.repo', 'http://github.com/u/my.repo', ` ${want}/ `, `${want}?tab=readme`, `${want}#top`, `${want}/pulls`]) assert.strictEqual(validateGitUrl(s), want, s)
  assert.deepStrictEqual(parseGitUrl(`${want}/tree/dev/new`), { url: want, branch: 'dev/new' })
  assert.strictEqual(validateGitUrl(`${want}.git`), `${want}.git`)
  assert.strictEqual(validateGitUrl('https://gitlab.com/a/b/c.git'), 'https://gitlab.com/a/b/c.git')
  assert.strictEqual(validateGitUrl('git@github.com:u/r.git'), 'git@github.com:u/r.git')
})
await test('unsafe or meaningless addresses are still refused', () => {
  for (const s of ['', 'repo', '/etc/passwd', '../x', 'file:///etc', 'ext::sh -c id', '--upload-pack=x', 'http://10.0.0.1/a/b', 'https://github.com/u/r;id', 'https://github.com/u/$(id)']) assert.throws(() => validateGitUrl(s), /Enter an https/, s)
})
await test('branches come default first, with the linked branch', async () => {
  const r = await listGitBranches({ gitUrl: 'https://github.com/u/r/tree/dev/new' })
  assert.deepStrictEqual(r, { branches: ['master', 'dev/new'], defaultBranch: 'master', gitUrl: 'https://github.com/u/r', linkedBranch: 'dev/new' })
})
await test('a user token is used for SSH addresses too, and never saved on the server', async () => {
  const r = await listGitBranches({ gitUrl: 'git@github.com:u/r.git', token: 'tok' })
  assert.ok(args().includes('https://x-access-token:tok@github.com/u/r.git'))
  assert.ok(args().includes('credential.helper='))
  assert.ok(!JSON.stringify(r).includes('tok'))
})
await test('an unreachable repository gives a clear reason', async () => {
  await assert.rejects(listGitBranches({ gitUrl: 'u/private' }), /connect your GitHub account/)
  await assert.rejects(listGitBranches({ gitUrl: 'u/private', token: 'tok' }), /connected GitHub account cannot open it/)
})
