# User guide

## Servers

### Connect a server
1. Open the **server menu** at the top (or **Change server** on the projects hub) and choose **Connect Server**.
2. Enter a name, the server's IP address or hostname, the SSH port (usually 22), the SSH user (usually `root`) and either the **password** or a **private SSH key**.
3. The panel logs in once to check the credentials before saving. If the login is rejected you see why (wrong password, port closed, unreachable host).

Credentials are kept on the panel's backend and are never sent back to the browser. An SSH key is safer than a password.

### Connect an AWS EC2 instance
1. In AWS, launch an instance with **Ubuntu 22.04/24.04**, **Debian 12** or **Amazon Linux 2023** and keep the key pair file (`.pem`) you download.
2. In its **security group**, allow inbound **SSH (22)**, **HTTP (80)** and **HTTPS (443)**. Give it an **Elastic IP**; a normal public IP changes whenever the instance is stopped.
3. In the panel choose **Connect Server → AWS EC2 / Cloud**, enter the public IP and choose the `.pem` file. Leave the username empty: the panel finds it (`ubuntu`, `ec2-user` or `admin`).
4. Point your domain's A record at the public IP and deploy as on any other server.

No AWS access keys are needed. The panel logs in as the instance's default user and works as root through `sudo`, so apps run under root's PM2 and live in `/var/www`; the SSH console opens as root too. The first deploy has an extra **Preparing the server** step that installs what is missing (Git, Node.js 22, nginx, PM2, certbot, build tools, the database engine you picked except MongoDB, and the app's language runtime), registers PM2 to start at boot, and adds 2 GB of swap on instances with less than 3 GB of memory. If port 80 or 443 is closed, the deploy says so and skips HTTPS; open it and redeploy.

Other cloud providers (DigitalOcean, Google Cloud, Hetzner, Vultr) work the same way in this tab.

### Connect shared hosting
Choose **Connect Server → Shared Panel** and enter the FTP host, port (usually 21), username and password from your hosting panel. The panel logs in once before saving, encrypted when the host supports it; SFTP works too if you enter its port. Deploying apps needs SSH, so use a VPS or cloud server for that.

### Switch servers
Pick a server in the server menu. The choice is remembered, and every screen reloads for that server: the projects hub, studio, databases, environment, logs, SSL, cron and deployments. An open project studio closes when you switch, because the project belongs to the previous server.

Each server shows live status — **online** with CPU, RAM, disk and running apps, or **unreachable** with the reason.

### What a connected server needs
bash and standard Linux tools. For full functionality: Node.js + PM2 (running apps), nginx (domains), certbot (HTTPS), Git, and the database CLIs your apps use. Missing tools are reported clearly when a feature needs them.

## Team access
The **owner** sees every server. **Admins** have full control (deploys, terminal, databases, domains, email) of the servers given to them and see no other server; a server an admin connects is theirs too. **Developers** and **viewers** only see what is shared with them. When inviting someone, tick one or more servers under the role to give them those servers (admins with full control, developers as Manager, viewers as Viewer). To change it later, in **Team Members → Manage access**, choose for each server:
- **Whole server** — every project on it, including projects added later, as **Manager** (deploy updates, restart, logs, env, files, git) or **Viewer** (status, logs, git history).
- **Only some projects** — open **Choose projects** and set Manager or Viewer per project. The member sees that server with only those projects.

Any connected server can be shared except the one the panel itself runs on.

Only the owner can change roles, invite or remove admins, choose an admin's servers, or connect and disconnect the DNS provider. Admins can share only their own servers with developers and viewers. Making someone else the owner turns the current owner into an admin who keeps the servers they had. The audit log shows the owner everything, and others their own actions and those on their servers.

Connecting servers, new deployments, terminal, databases, nginx, SSL and cron stay with the owner and the server's admins. Members with a server or project shared with them can look up repository branches and see the organization's domains on the Deploy page, but cannot deploy or change DNS.

## Projects hub
Lists the projects found on the selected server: folders in `/var/www` and `/home/*/htdocs`, apps running under PM2, and the domains nginx serves for them. Projects deployed through the panel appear with their recorded name and domain. Open a project to enter its studio.

## Project studio
Everything runs on the server the project lives on (shown in the studio header).

| Tab | What you can do |
|---|---|
| **Preview** | The live site in desktop or mobile frame (with a proxy mode for sites that block framing). |
| **Code** | File tree, editor, create / upload / delete files, terminal in the project folder. |
| **Database** | The project's databases — see [Databases](#databases). |
| **Env** | Edit the project's `.env` (`.env`, `.env.production` or `.env.local`, whichever exists). |
| **Logs** | PM2 output and error logs. |
| **Git** | Status, pull, commit & push, history, roll back to a commit, pull-and-update (pull, install, build, reload). |
| **Settings** | Project settings, domain/SSL, delete project. |

Deleting a project can remove its PM2 process, nginx site, database and files; the panel's own folder and system folders are always protected, and a database that another project's settings use is kept.

## Native mobile app
Studio → **Settings → Mobile app → Native app (React Native)** turns the project's website into Android and iOS store apps (owners and admins; the project needs a domain with SSL).

The panel generates a React Native (Expo) app that shows the site full-screen, with a splash screen, the Android back button, an offline screen and native features you switch on: push notifications, Face ID / fingerprint, haptics, the share sheet, camera and microphone, location, and links to your domain opening the app. The website reaches them through `window.NativeApp` (the snippet is on the page). Website changes appear in the app straight away; rebuild only when you change the app's settings.

Build it one of three ways:

| | Builds | Needs |
|---|---|---|
| **Android + iOS (GitHub Actions)** | Android `.apk` + `.aab` (Gradle, Android SDK) and iOS `.ipa` or a simulator build (Xcode on a GitHub Mac) | Your GitHub account connected under Git Repository. The panel creates a private repository (or uses one you name), pushes the app and starts the build; download the results on the page. |
| **Android on this server** | Android `.apk` + `.aab`, signed with an upload key created on the server | JDK 17 and the Android SDK (**Install build tools** installs both), about 4 GB of RAM + swap and 12 GB of disk. Download a backup of the upload key; Google Play only accepts updates signed with it. |
| **Source code** | A `.zip` to open in Android Studio / Xcode | — |

Store signing for GitHub builds uses the repository's Actions secrets (the page lists which are set): `ANDROID_KEYSTORE_BASE64` + `ANDROID_KEYSTORE_PASSWORD` for Google Play; `IOS_P12_BASE64`, `IOS_P12_PASSWORD`, `IOS_PROFILE_BASE64` for the App Store; optionally `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_KEY_BASE64` to upload to TestFlight. Without them you get a debug-signed APK to test and an iOS simulator build. Raise the build number before every store upload. Sign in with GitHub again if a build says the connection lacks the `workflow` permission.

## AI project agent
The left panel of the studio (and the agent drawer in Code Studio).

1. **Connect a model** — click the gear and add an API key for **Claude** (console.anthropic.com), **ChatGPT** (platform.openai.com) or **Gemini** (aistudio.google.com/apikey). One is enough; you can change the model name and the default provider there.
2. **Ask for a change** — e.g. "Change the hero heading to …", "Add a contact form", "The login page is blank — fix it". The agent reads the code, edits files, and runs the project's build / type-check / tests to verify. You see its reasoning (Claude, Gemini), each file it opens or edits and each command with its output.
3. **Review** — every changed file with a diff; revert one file or all of them.
4. **Deploy** — optionally commit the changed files to Git, then restart the project's PM2 app. Static sites that the agent rebuilt are live immediately.

**Stop** interrupts the agent at any time. Conversations are saved per project and server; a conversation keeps the model it started with (start a new one to switch). Cost is shown for Claude; ChatGPT and Gemini show token counts.

What the agent cannot do: edit outside the project folder, `.git` or `node_modules`; use pipes or arbitrary programs; restart, stop or deploy apps; run `git commit/push`. Note that builds and `npm install` execute the project's own scripts.

## 1-click deploy
Opens from **1-Click Deploy** and deploys to the **selected server** using its saved login.

1. **Source**
   - **GitHub** — pick one of your repositories (connect a token for private repos) or paste a repository link. Its branches load into the **Branch** list; pick one, or choose **Analyze** to use the one shown.
   - **Upload project** — drop a `.zip`, `.tar.gz`, `.tgz` or `.tar` (up to 2 GB; leave out `node_modules`). Uploads go in 8 MB chunks and resume after network hiccups. A single wrapping folder (as in GitHub's *Download ZIP*) is removed automatically.
2. **App** — the detected stack with the evidence behind it, the app name (installed in `/var/www/<name>`), the domain, and extra environment variables. **Advanced** lets you override the app type, build/start commands, output folder, app folder or port.
3. **Database** (optional)
   - **Create new database** — PostgreSQL, MySQL/MariaDB, MongoDB or SQLite; a database and user with a random password are created.
   - **Use existing database** — share a PostgreSQL, MySQL or MongoDB database the selected server's projects already use, e.g. one master database for several microservices. The new app gets the login the current apps use; if none works, or it is a system account such as root, it gets its own user. Existing data and logins are not changed. **Run this app's database migrations** is off by default (also for later updates): turn it on only for the service that manages the tables.
   - **Upload database file** — `.sql` / `.sql.gz` (MySQL or PostgreSQL, detected automatically), `.dump` (pg_dump custom format) or `.sqlite` / `.db`; it is imported into the new database.
   - Connection settings (`DATABASE_URL`, `DB_HOST`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`, `MONGODB_URI`, …) are added to the app's `.env`. If MySQL's admin login needs a password, enter it under the MySQL admin option.
4. **Launch** — HTTPS via Let's Encrypt (requires the domain's DNS A record to point at the server), a summary, and **Deploy**.

The progress screen shows the current step and its details, a percentage, the remaining time, a checklist of the steps and an expandable log. On success you get the live URL and the database credentials; on failure, the reason, the step it failed in, and **Try again**.

Redeploying the same app keeps the previous version as `/var/www/<app>.previous-<timestamp>` and keeps the existing `.env`. A domain already used by another site is never overwritten unless you tick **Replace existing site**.

## Databases
Available from the dashboard and inside each project's studio. The panel finds databases from each project's `.env` files (`DATABASE_URL`, `MONGODB_URI`, `MYSQL_*`, `DB_*`, `PG*`, `REDIS_URL`, SQLite paths) and from the database servers themselves (PostgreSQL via the `postgres` system user, MySQL via credentials found in projects, MongoDB and Redis on localhost), and links each database to its project.

**Unused databases:** on **Self-Hosted Supabase & DBs**, the **Unused** filter lists databases left over from deleted apps: no project, open connection, config file, source code or running process on the server uses them. **Delete** checks again, saves a backup in `/var/backups/autodeploy-db`, then drops the database. Databases that something still uses show what it is.

- **Data** — paginated rows, search across all columns (MongoDB: text or a JSON filter; Redis: a key pattern), open long values, insert and delete rows (tables with a primary key), export to JSON, drop table.
- **Structure** — columns, types, primary keys, defaults.
- **Query console** — run SQL, MongoDB shell expressions or Redis commands directly. Write queries change live data.

## Domain email
**Email** in the top menu (on phones, in the bottom bar). Requires the mail server to be set up once on the panel host — see [Operations → Mail server](OPERATIONS.md#mail-server).

Owners and admins see only their own organization's mailboxes. Only super admins see everyone's.

Email shows only the selected server's domains and mailboxes; pick **Server** on a domain to list it under another one. One mail server, on the panel machine, delivers mail for all of them.

Tabs across the top: **Webmail**, **Mailboxes**, **Domains & DNS**, **Delivery log** and **Mail app settings**.

- **Mailboxes** — create `you@yourdomain.com` with a password and quota; edit, suspend or delete (stored mail is archived, not erased). **Mail app settings** shows the IMAP / POP3 / SMTP settings for Outlook, Apple Mail, phones and apps.
- **Webmail** — opens on your inbox, laid out like a familiar mail app: folders on the left, search on top, and your mailboxes under the round button at the top right. Star, select, delete or mark several messages; reply, reply all or forward (attachments included). Compose opens in the corner, so you can keep reading while you write. Unsent messages are not saved as drafts. Colours follow the panel's light/dark switch.
- **Domains & DNS** — the MX, SPF, DKIM, DMARC, A and PTR records each domain needs, checked live against public DNS; an optional catch-all address per domain.
- **Delivery log** — every delivery attempt (sent / deferred / bounced) with the reason.

## Administration
System admins see the super-admin console: users (create, suspend, reset password, revoke sessions, impersonate), organizations and plans, servers across all organizations, subscriptions, platform settings, audit logs and idempotency records.
