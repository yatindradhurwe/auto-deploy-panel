import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync, spawn } from 'child_process'

// updateProject on throwaway Git repos. npm, pm2, nginx and systemctl are stand-ins that only write to a log.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'autodeploy-update-test-'))
process.env.AUTODEPLOY_DB_PATH = path.join(TMP, 'db.json')
const { updateProject } = await import('../services/project-ops.service.js')

const BIN = path.join(TMP, 'bin'), LOG = path.join(TMP, 'calls.log')
const script = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 }) }
const say = (name) => `echo "${name} $(basename "$PWD") $*" >> ${LOG}`
script(`${BIN}/npm`, `${say('npm')}\n[ "$1" = run ] && [ -f BROKEN ] && exit 1\nexit 0`)
script(`${BIN}/nginx`, 'exit 0'); script(`${BIN}/systemctl`, 'exit 0'); 
script(`${BIN}/pm2`, `[ "$1" = jlist ] && { cat ${TMP}/pm2.json; exit 0; }\n[ "$1" = describe ] || [ "$1" = save ] || echo "pm2 $*" >> ${LOG}`)

const env = { ...process.env, PATH: `${BIN}:${process.env.PATH}` }
const host = {
  exists: async (p) => fs.existsSync(p),
  exec: (cmd, { cwd, onData = () => {} } = {}) => new Promise((resolve) => {
    let stdout = ''
    const c = spawn('bash', ['-c', cmd], { cwd, env })
    c.stdout.on('data', (d) => { stdout += d; onData(String(d), false) }); c.stderr.on('data', (d) => onData(String(d), true))
    c.on('close', (code) => resolve({ code, stdout }))
  })
}
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
function project(name, files) {
  const origin = path.join(TMP, `${name}.git`), dir = path.join(TMP, name)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['clone', '-q', origin, dir], { stdio: 'pipe' })
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) }
  git(dir, 'checkout', '-q', '-B', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'first'); git(dir, 'push', '-q', 'origin', 'main')
  return dir
}
const push = (dir, file, text = String(Math.random())) => {
  if (text === null) fs.rmSync(path.join(dir, file)); else fs.writeFileSync(path.join(dir, file), text)
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'change'); git(dir, 'push', '-q', 'origin', 'main'); return git(dir, 'rev-parse', 'HEAD')
}
const calls = () => { const t = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : ''; fs.rmSync(LOG, { force: true }); return t }
const poll = (dir) => updateProject(host, { projectPath: dir, appName: path.basename(dir), branch: 'main', onlyIfChanged: true })
const PKG = '{"scripts":{"build":"x"}}'
let passed = 0
const test = async (name, fn) => { await fn(); passed++; console.log(`ok - ${name}`) }

try {
  const mono = project('mono', { 'apps/web/package.json': PKG, 'apps/web/package-lock.json': '{}', 'services/core/requirements.txt': '', 'services/core/alembic.ini': '', '.gitignore': '.venv\n' })
  script(`${mono}/services/core/.venv/bin/python`, `[ "$3" = --version ] && exit 1; ${say('python')}`)
  script(`${mono}/services/core/.venv/bin/alembic`, `${say('alembic')}\n[ ! -f BROKEN ]`)
  const proc = (name, cwd) => ({ name, pm2_env: { pm_cwd: cwd } })
  fs.writeFileSync(`${TMP}/pm2.json`, JSON.stringify([proc('mono', `${mono}/apps/web`), proc('mono-core', `${mono}/services/core`), proc('neighbour', `${mono}-two/apps/web`)]))
  const deployed = () => fs.readFileSync(`${mono}/.git/autodeploy-deployed`, 'utf8').trim()

  await test('a project without a record is not redeployed when nothing is new', async () => {
    assert.strictEqual((await poll(mono)).unchanged, true); assert.strictEqual(calls(), '')
  })
  await test('a push from another computer builds apps/*, updates services/* and restarts only this project', async () => {
    const other = path.join(TMP, 'other'); execFileSync('git', ['clone', '-q', `${TMP}/mono.git`, other], { stdio: 'pipe' })
    const sha = push(other, 'a.txt')
    assert.ok(!(await poll(mono)).unchanged)
    const c = calls()
    for (const x of ['npm web ci', 'npm web run build', 'python core -m ensurepip', 'python core -m pip install', 'alembic core upgrade head', 'pm2 reload mono ', 'pm2 restart mono-core']) assert.ok(c.includes(x), `${x} missing in:\n${c}`)
    assert.ok(!c.includes('neighbour')); assert.ok(c.indexOf('run build') < c.indexOf('pm2')); assert.strictEqual(deployed(), sha)
  })
  await test('a push from the server folder itself is deployed, once', async () => {
    const sha = push(mono, 'b.txt')
    assert.ok(!(await poll(mono)).unchanged); assert.ok(calls().includes('npm web run build')); assert.strictEqual(deployed(), sha)
    assert.strictEqual((await poll(mono)).unchanged, true); assert.strictEqual(calls(), '')
  })
  for (const [what, file] of [['build', 'apps/web/BROKEN'], ['migration', 'services/core/BROKEN']]) {
    await test(`a failed ${what} restarts nothing, is not retried by the timer, and the next push deploys`, async () => {
      const before = deployed(); push(mono, file)
      await assert.rejects(poll(mono)); assert.ok(!calls().includes('pm2')); assert.strictEqual(deployed(), before)
      await assert.rejects(poll(mono), /last deploy of \w+ failed/); assert.strictEqual(calls(), '')
      const sha = push(mono, file, null)
      assert.ok(!(await poll(mono)).unchanged); assert.ok(calls().includes('pm2 restart mono-core')); assert.strictEqual(deployed(), sha)
    })
  }
  await test('other layouts work as before and get no record', async () => {
    const plain = project('plain', { 'package.json': PKG })
    push(plain, 'a.txt'); assert.strictEqual((await poll(plain)).unchanged, true); assert.strictEqual(calls(), '')
    await updateProject(host, { projectPath: plain, appName: 'plain', branch: 'main' })
    const c = calls(); assert.ok(c.includes('npm plain run build') && c.includes('pm2 reload plain') && !c.includes('mono'))
    assert.ok(!fs.existsSync(`${plain}/.git/autodeploy-deployed`))
  })
  console.log(`\n${passed} project update tests passed`)
} finally { fs.rmSync(TMP, { recursive: true, force: true }) }
