import { q, GIT_AS_OWNER } from './host.service.js'
import { otherDatabaseUsers } from './database.service.js'
import { loadEnv, NO_MIGRATIONS_FILE } from './deploy-pipeline.service.js'
import { rewriteBuildScript, removeStackScript } from './supabase-stack.service.js'

/**
 * Project lifecycle operations (update from Git, delete) through a host executor, so they run
 * the same way on the panel host and on any connected server.
 */

const APP_RE = /^[A-Za-z0-9._-]{1,100}$/
const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,100}$/
const DOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i
const PROTECTED_DIRS = new Set(['/', '/root', '/home', '/var', '/var/www', '/var/www/html', '/etc', '/usr'])
const httpError = (status, message) => Object.assign(new Error(message), { status })

function checkDir(dir) {
  dir = String(dir || '').trim().replace(/\/+$/, '')
  if (!/^\/[A-Za-z0-9._\/-]+$/.test(dir) || dir.split('/').includes('..')) throw httpError(400, 'Invalid project path.')
  return dir
}

/**
 * Shell helpers for repos that keep npm websites in apps/* and Python services in services/*, with no package.json
 * at the root, in frontend/ or in backend/. IS_MONO is 1 for them. Only these repos record what was deployed:
 * their server folder is also used to commit from, so its HEAD does not say what is running.
 */
const MONO = `IS_MONO=0
if [ ! -f package.json ] && [ ! -f pnpm-workspace.yaml ] && [ ! -f pnpm-lock.yaml ] && [ ! -f frontend/package.json ] && [ ! -f backend/package.json ] && ls apps/*/package.json >/dev/null 2>&1; then IS_MONO=1; fi
DEPLOYED=.git/autodeploy-deployed; FAILED=.git/autodeploy-failed
`

/**
 * Pull the latest code, install/build, reload PM2.  onLog(text, isError)
 */
export async function updateProject(host, { projectPath, appName, branch, gitRepoUrl = '', githubToken = '', onlyIfChanged = false }, onLog = () => {}) {
  const dir = checkDir(projectPath || (appName ? `/var/www/${appName}` : ''))
  // No branch given → stay on the branch the folder already tracks; never switch a project onto 'main' by default.
  if (!branch && await host.exists(`${dir}/.git`)) branch = (await host.exec(`${GIT_AS_OWNER}G rev-parse --abbrev-ref HEAD`, { cwd: dir })).stdout?.trim()
  if (!branch || branch === 'HEAD') branch = 'main'
  if (!BRANCH_RE.test(branch)) throw httpError(400, 'Invalid branch name.')
  const app = appName && APP_RE.test(appName) ? appName : dir.split('/').pop()
  const step = (t) => onLog(`\n=== ${t} ===\n`)
  const run = async (script) => {
    let tail = ''
    const r = await host.exec(script, { cwd: dir, timeout: 20 * 60 * 1000, onData: (d, isErr) => { const t = d.replace(/(https:\/\/)[^@\s/]+@/g, '$1***@'); tail = (tail + t).slice(-600); onLog(t, isErr) } })
    if (r.code !== 0) throw new Error(`Command failed (exit ${r.code}): ${tail.replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').slice(-4).join(' | ')}`)
    return tail
  }

  step(`Pulling ${branch} from Git`)
  if (!await host.exists(`${dir}/.git`)) {
    if (!gitRepoUrl) throw httpError(400, `${dir} is not a Git repository.`)
    const clean = gitRepoUrl.replace(/^https:\/\/[^@/]+@/, 'https://')
    const url = githubToken && /^https:\/\/github\.com\//.test(clean) ? clean.replace(/^https:\/\//, `https://x-access-token:${githubToken}@`) : clean
    const r = await host.exec(`git -c credential.helper= clone --branch ${q(branch)} ${q(url)} ${q(dir)} && git -C ${q(dir)} remote set-url origin ${q(clean)}`, { timeout: 600000, onData: (d, isErr) => onLog(d.replace(/(https:\/\/)[^@\s/]+@/g, '$1***@'), isErr) })
    if (r.code !== 0) throw new Error(`Could not clone ${clean}. If the repository is private, connect your GitHub account first.`)
  } else {
    const pulled = await run(`
set -e
${GIT_AS_OWNER}
ORIGIN=$(G remote get-url origin 2>/dev/null | sed -E 's#https://[^@]+@#https://#')
TOKEN=${q(githubToken)}
if [ -n "$TOKEN" ] && echo "$ORIGIN" | grep -q '^https://github.com/'; then
  G -c credential.helper= fetch "$(echo "$ORIGIN" | sed "s#https://#https://x-access-token:$TOKEN@#")" ${q(branch)}
else
  G fetch origin ${q(branch)}
fi
# Periodic syncs stop here when nothing new was pushed, so idle projects are not rebuilt and restarted every interval
${MONO}NEW=$(G rev-parse FETCH_HEAD)
if [ $IS_MONO = 1 ] && [ -f $DEPLOYED ]; then CURRENT=$(cat $DEPLOYED); else CURRENT=$(G rev-parse HEAD); fi
# A commit that failed is not rebuilt every few minutes: it stays failed until a new push or a manual update
if [ ${onlyIfChanged ? 1 : 0} = 1 ] && [ $IS_MONO = 1 ] && [ "$(cat $FAILED 2>/dev/null)" = "$NEW" ]; then
  echo "The last deploy of $(echo $NEW | cut -c1-7) failed. Push a fix, or update the project by hand to try again." >&2
  exit 1
fi
if [ ${onlyIfChanged ? 1 : 0} = 1 ] && [ "$CURRENT" = "$NEW" ]; then
  G log -1 FETCH_HEAD --format='Already at %h — %s, nothing to deploy.'
  echo __AUTODEPLOY_UNCHANGED__
  exit 0
fi
# Refuse a commit with unresolved merge conflicts before any file is touched (the live code stays as it is)
CONFLICTS=$(G grep -lE '^(<<<<<<<|>>>>>>>)( |$)' FETCH_HEAD -- . ':(exclude)*.md' 2>/dev/null | sed 's#^FETCH_HEAD:##' | head -8 | tr '\n' ' ' || true)
if [ -n "$CONFLICTS" ]; then
  echo "Not deploying: the latest commit on ${branch} has unresolved merge conflicts (<<<<<<< markers) in: $CONFLICTS— resolve them, commit and push, then Publish again. Nothing on the server was changed." >&2
  exit 1
fi
# The server's env files win over copies tracked in the repo (they hold this server's secrets and the panel's settings)
KEEP=$(mktemp -d)
for f in .env .env.local .env.production; do [ -f "$f" ] && cp -p "$f" "$KEEP/$f"; done
# Local edits to tracked files are set aside (git stash list); untracked files such as uploads and
# runtime data stay where they are, except ones the new commit itself adds
G stash >/dev/null 2>&1 || true
G checkout -f -B ${q(branch)} FETCH_HEAD
G reset --hard FETCH_HEAD
for f in .env .env.local .env.production; do [ -f "$KEEP/$f" ] && cp -p "$KEEP/$f" "$f" && echo "Kept the server's $f"; done
rm -rf "$KEEP"
${MONO}if [ $IS_MONO = 1 ]; then
  # Counts as failed until the last step. Without a record of what runs, note the old commit so a retry is not skipped
  [ -f $DEPLOYED ] || echo "$CURRENT" > $DEPLOYED
  echo "$NEW" > $FAILED
fi
G log -1 --format='Now at %h — %s'`)
    if (pulled.includes('__AUTODEPLOY_UNCHANGED__')) return { message: `${app} is already up to date.`, unchanged: true }
  }

  step('Installing dependencies and building')
  await run(`
set -e
npm_install() { if [ -f package-lock.json ]; then npm ci --include=dev --no-audit --no-fund || npm install --include=dev --legacy-peer-deps --no-audit --no-fund; else npm install --include=dev --legacy-peer-deps --no-audit --no-fund; fi; }
has_build() { [ -f package.json ] && grep -q '"build"[[:space:]]*:' package.json; }
if [ -f pnpm-workspace.yaml ] || [ -f pnpm-lock.yaml ]; then
  # pnpm workspace (apps/*, packages/*): one install at the root links the workspace:* packages
  export CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0; PNPM=$(command -v pnpm || echo 'corepack pnpm')
  $PNPM install --frozen-lockfile --prod=false || $PNPM install --no-frozen-lockfile --prod=false
  for d in apps/*/; do [ -f "$d/package.json" ] && grep -q '"build"[[:space:]]*:' "$d/package.json" && (cd "$d" && NODE_ENV=production $PNPM run build); done
elif [ -f frontend/package.json ]; then (cd frontend && npm_install && npm run build); fi
if [ ! -f pnpm-workspace.yaml ] && [ ! -f pnpm-lock.yaml ] && [ -f backend/package.json ]; then (cd backend && npm_install && if has_build; then npm run build; fi); fi
if [ -f package.json ] && [ ! -f pnpm-workspace.yaml ] && [ ! -f pnpm-lock.yaml ] && [ ! -f frontend/package.json ] && [ ! -f backend/package.json ]; then npm_install; if has_build; then npm run build; fi; fi
if [ -f composer.json ]; then COMPOSER_ALLOW_SUPERUSER=1 composer install --no-dev --optimize-autoloader --no-interaction; fi
# Apps on a shared database can be deployed with migrations off
MIGRATE=1; if [ -f ${NO_MIGRATIONS_FILE} ]; then MIGRATE=0; echo "Database migrations are off for this app"; fi
if [ -f artisan ]; then [ $MIGRATE = 0 ] || php artisan migrate --force || true; php artisan config:cache || true; fi
# Python apps at the root or in a backend/workspace folder: refresh dependencies and apply Alembic migrations
for d in . backend server api services/*; do
  [ -x "$d/venv/bin/pip" ] || continue
  if [ -f "$d/requirements.txt" ]; then (cd "$d" && venv/bin/pip install -r requirements.txt); fi
  if [ $MIGRATE = 1 ] && [ -f "$d/alembic.ini" ]; then (cd "$d" && ${loadEnv}; venv/bin/alembic upgrade head) || echo "Migrations reported an error (see above)"; fi
done
${MONO}if [ $IS_MONO = 1 ]; then
  for d in apps/*/; do
    [ -f "$d/package.json" ] || continue
    echo "--- $d"
    (cd "$d"; npm_install; if has_build; then NODE_ENV=production npm run build; fi)
  done
  # Services with a .venv (made by uv or python -m venv). An error stops here, before anything is restarted
  for d in services/*/; do
    [ -x "$d/.venv/bin/python" ] || continue
    echo "--- $d"
    (cd "$d"
      if [ -f requirements.txt ]; then
        # uv leaves pip out of the folders it makes
        .venv/bin/python -m pip --version >/dev/null 2>&1 || .venv/bin/python -m ensurepip
        .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
      fi
      if [ $MIGRATE = 1 ] && [ -f alembic.ini ]; then ${loadEnv}; .venv/bin/alembic upgrade head; fi)
  done
fi
# Apps migrated from Supabase: the new build points at the app's own Supabase services again
${rewriteBuildScript(app, dir)}
# Install/build ran as root: hand new files back to the folder's owner (site users on CloudPanel etc.)
if [ "$(stat -c %U .)" != root ] && [ "$(id -u)" = 0 ]; then chown -R --from=root:root --reference=. . ; fi`)

  step(`Reloading ${app}`)
  await run(`
if pm2 describe ${q(app)} >/dev/null 2>&1; then pm2 reload ${q(app)} --update-env || pm2 restart ${q(app)} --update-env; pm2 save >/dev/null
else
  APPS=$(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=JSON.parse(s.slice(s.indexOf("[")));console.log(a.filter(p=>(p.pm2_env.pm_cwd||"").startsWith(process.argv[1])).map(p=>p.name).join(" "))}catch(e){}})' ${q(dir)} 2>/dev/null)
  if [ -n "$APPS" ]; then for a in $APPS; do pm2 reload "$a" --update-env || pm2 restart "$a" --update-env; done; pm2 save >/dev/null
  else echo "No PM2 process runs from this project (static or PHP site) — nothing to reload."; fi
fi
${MONO}if [ $IS_MONO = 1 ]; then
  # The project's other processes (services/*) run the new code too. They keep their own environment
  OTHERS=$(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s.slice(s.indexOf("[")));const [dir,app]=process.argv.slice(1);console.log(a.filter(p=>p.name!==app&&(p.pm2_env.pm_cwd||"").startsWith(dir+"/")).map(p=>p.name).join(" "))})' ${q(dir)} ${q(app)})
  for a in $OTHERS; do pm2 restart "$a"; done
  if [ -n "$OTHERS" ]; then pm2 save >/dev/null; fi
  ${GIT_AS_OWNER}
  G rev-parse HEAD > $DEPLOYED; rm -f $FAILED
fi
nginx -t >/dev/null 2>&1 && systemctl reload nginx 2>/dev/null || true
echo "Update complete."`)
  return { message: `Updated ${app} from ${branch}.` }
}

/**
 * Remove a project's PM2 process, nginx site, database and files.
 */
export async function deleteProject(host, opts) {
  const appName = String(opts.appName || '').trim()
  if (appName && !APP_RE.test(appName)) throw httpError(400, 'Invalid app name.')
  const dir = opts.projectPath ? checkDir(opts.projectPath) : ''
  const domain = String(opts.domain || '').replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].trim().toLowerCase()
  if (domain && !DOMAIN_RE.test(domain)) throw httpError(400, 'Invalid domain.')
  const dbName = String(opts.dbName || '').trim()
  if (dbName && !/^[A-Za-z0-9_]{1,63}$/.test(dbName)) throw httpError(400, 'Invalid database name.')

  let note = ''
  const lines = ['echo "=== Deleting ' + (appName || domain || dir).replace(/"/g, '') + ' ==="']
  if (opts.deletePm2 !== false && appName) {
    lines.push(`echo "Removing PM2 process ${appName}"`, `pm2 delete ${q(appName)} 2>&1 || true`, 'pm2 save >/dev/null 2>&1 || true')
    // The app's local Supabase services (auth, rest, storage, functions), if it was migrated with them
    lines.push(removeStackScript(appName.toLowerCase()))
  }
  if (opts.deleteNginx !== false && domain) {
    lines.push(`echo "Removing nginx site ${domain}"`,
      `rm -f ${['/etc/nginx/sites-available/', '/etc/nginx/sites-enabled/'].flatMap(d => [q(`${d}${domain}.conf`), q(`${d}${domain}`)]).join(' ')}`,
      'nginx -t 2>&1 && systemctl reload nginx 2>&1 || true')
  }
  if (opts.deleteDb !== false && dbName && !['postgres', 'mysql', 'sys', 'information_schema', 'performance_schema'].includes(dbName)) {
    // Microservices can share one database: it stays while another project uses it, or when that can't be checked
    const users = await otherDatabaseUsers(host, dbName, { projectPath: dir, appName, registered: opts.registered }).catch(() => null)
    if (!users) {
      note = ` Database ${dbName} was kept: could not check whether other projects use it.`
    } else if (users.length) {
      note = ` Database ${dbName} was kept because ${users.join(', ')} also use${users.length === 1 ? 's' : ''} it.`
    } else {
      lines.push(`echo "Dropping database ${dbName} (if it exists)"`,
        `runuser -u postgres -- dropdb --if-exists ${q(dbName)} 2>&1 || true`,
        `mysql -e ${q(`DROP DATABASE IF EXISTS \`${dbName}\``)} 2>&1 || true`)
    }
    if (note) lines.push(`echo ${q(note.trim())}`)
  }
  if (opts.deleteFiles !== false && dir) {
    const isPanel = /\/auto-deploy-panel$/.test(dir)
    if (PROTECTED_DIRS.has(dir) || isPanel || dir.split('/').filter(Boolean).length < 3) {
      lines.push(`echo "Skipped deleting protected folder ${dir}"`)
    } else {
      lines.push(`echo "Removing ${dir}"`, `rm -rf -- ${q(dir)}`)
    }
  }
  lines.push('echo "=== Done ==="')
  const r = await host.exec(lines.join('\n'), { timeout: 300000 })
  return { message: `Deleted ${appName || domain || dir}${host.isLocal ? '' : ` on ${host.label}`}.${note}`, output: r.stdout + r.stderr }
}
