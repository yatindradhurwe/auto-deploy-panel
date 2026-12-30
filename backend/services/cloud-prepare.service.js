/**
 * Gets a fresh cloud instance (AWS EC2, …) ready for deployments. Cloud images are bare: no Node.js,
 * nginx, PM2 or certbot, little memory and no swap. The scripts run as root, install only what is
 * missing and can run again on every deploy.
 *
 * Supported: Ubuntu / Debian (apt) and Amazon Linux 2023 (dnf).
 */

export const CLOUD_SWAP_MB = 2048

/** Cloud servers are set up by the panel; other servers keep whatever their owner installed. */
export const isCloudServer = (server) => server?.serverType === 'cloud'

const HELPERS = `
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
have() { command -v "$1" >/dev/null 2>&1; }
if have apt-get; then PM=apt; elif have dnf; then PM=dnf; else
  echo "This Linux version is not supported. Launch the instance with Ubuntu 22.04/24.04, Debian 12 or Amazon Linux 2023." >&2; exit 1
fi
# A new instance runs its own updates on first boot: wait for the package manager instead of failing
UPDATED=
refresh() {
  [ "$PM" = apt ] && [ -z "$UPDATED" ] || return 0
  for i in 1 2 3 4 5 6 7 8 9 10 11 12; do apt-get update -qq && { UPDATED=1; return 0; }; echo "Waiting for the package manager…"; sleep 10; done
  return 1
}
pkg() {
  refresh || return 1
  echo "Installing $*"
  if [ "$PM" = apt ]; then apt-get -o DPkg::Lock::Timeout=300 install -y -qq "$@" >/tmp/.ad-pkg.log 2>&1; else dnf install -y -q "$@" >/tmp/.ad-pkg.log 2>&1; fi
  rc=$?; [ $rc = 0 ] || tail -n 15 /tmp/.ad-pkg.log >&2; rm -f /tmp/.ad-pkg.log; return $rc
}
`

const DATABASES = {
  postgresql: `
if [ "$PM" = apt ]; then
  # The client alone also provides psql; the server creates the postgres user
  have psql && getent passwd postgres >/dev/null || pkg postgresql || exit 1
else
  have postgresql-setup || pkg postgresql16-server || exit 1
  if [ ! -f /var/lib/pgsql/data/PG_VERSION ]; then
    postgresql-setup --initdb >/dev/null || exit 1
    # Apps log in over 127.0.0.1 with a password; the default there is ident
    sed -i -E '/^host/s/ident$/scram-sha-256/' /var/lib/pgsql/data/pg_hba.conf
  fi
fi
systemctl enable --now postgresql || exit 1`,
  mysql: `
if ! have mysqld && ! have mariadbd; then
  if [ "$PM" = dnf ]; then pkg mariadb105-server || exit 1
  else refresh; if apt-cache show mysql-server >/dev/null 2>&1; then pkg mysql-server || exit 1; else pkg mariadb-server || exit 1; fi; fi # Debian only has MariaDB
fi
systemctl enable --now mysql 2>/dev/null || systemctl enable --now mariadb || exit 1`,
  sqlite: `have sqlite3 || pkg $([ "$PM" = apt ] && echo sqlite3 || echo sqlite) || true`
}

/** Installs the base stack: git, Node.js, nginx, PM2, certbot, swap and, when asked, the database engine. */
export function prepareScript({ engine = null } = {}) {
  return `${HELPERS}
have cloud-init && { timeout 300 cloud-init status --wait >/dev/null 2>&1 || true; }

NEED=
for c in git curl unzip tar gzip openssl; do have $c || NEED="$NEED $c"; done
if ! have make || ! have g++; then [ "$PM" = apt ] && NEED="$NEED build-essential" || NEED="$NEED gcc-c++ make"; fi
[ -z "$NEED" ] || pkg $NEED ca-certificates || exit 1

# Builds run out of memory on small instances (t2/t3.micro has 1 GB)
if [ "$(awk '/^MemTotal:/{print int($2/1024)}' /proc/meminfo)" -lt 3000 ] && [ -z "$(tail -n +2 /proc/swaps)" ] && [ ! -e /swapfile ] && [ "$(df -Pm / | awk 'NR==2{print $4}')" -gt ${CLOUD_SWAP_MB + 2500} ]; then
  echo "Adding ${CLOUD_SWAP_MB / 1024} GB of swap"
  if dd if=/dev/zero of=/swapfile bs=1M count=${CLOUD_SWAP_MB} status=none && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  else rm -f /swapfile; echo "Could not add swap; continuing without it"; fi
fi

if ! have node || ! have npm; then
  echo "Installing Node.js 22"
  if [ "$PM" = apt ]; then curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/.ad-node.sh; else curl -fsSL https://rpm.nodesource.com/setup_22.x -o /tmp/.ad-node.sh; fi
  bash /tmp/.ad-node.sh >/dev/null 2>&1; rm -f /tmp/.ad-node.sh
  pkg nodejs
  have npm || pkg npm
  have node && have npm || { echo "Node.js could not be installed." >&2; exit 1; }
fi

have nginx || pkg nginx || exit 1
mkdir -p /etc/nginx/sites-available /etc/nginx/sites-enabled /var/www
# Amazon Linux's nginx only reads conf.d
grep -qs 'sites-enabled' /etc/nginx/nginx.conf /etc/nginx/conf.d/*.conf || echo 'include /etc/nginx/sites-enabled/*.conf;' > /etc/nginx/conf.d/autodeploy-sites.conf
systemctl enable --now nginx || { echo "nginx did not start (is another web server using port 80?)." >&2; exit 1; }

if ! have pm2; then echo "Installing PM2"; npm install -g pm2 --no-audit --no-fund --loglevel=error || exit 1; fi
# Apps come back after the instance is stopped and started
[ -f /etc/systemd/system/pm2-root.service ] || pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || echo "PM2 could not be registered to start at boot"

if ! have certbot; then
  if [ "$PM" = apt ]; then pkg certbot python3-certbot-nginx || true
  else pkg certbot python3-certbot-nginx || { echo "Installing certbot with pip"; pkg python3 python3-pip augeas-libs; python3 -m venv /opt/certbot && /opt/certbot/bin/pip install -q certbot certbot-nginx && ln -sf /opt/certbot/bin/certbot /usr/bin/certbot; }
  fi
  have certbot || echo "certbot could not be installed; HTTPS will not be available"
fi
# apt's certbot renews by itself; elsewhere certificates would silently expire
if [ "$PM" = dnf ] && have certbot && ! systemctl enable --now certbot-renew.timer >/dev/null 2>&1; then
  printf '[Unit]\\nDescription=Renew certificates\\n[Service]\\nType=oneshot\\nExecStart=/usr/bin/certbot renew -q\\n' > /etc/systemd/system/autodeploy-certbot.service
  printf '[Unit]\\nDescription=Renew certificates twice a day\\n[Timer]\\nOnCalendar=*-*-* 03,15:00:00\\nRandomizedDelaySec=1h\\nPersistent=true\\n[Install]\\nWantedBy=timers.target\\n' > /etc/systemd/system/autodeploy-certbot.timer
  systemctl daemon-reload; systemctl enable --now autodeploy-certbot.timer
fi
${DATABASES[engine] || ''}
echo "Ready: Node $(node -v), $(nginx -v 2>&1 | sed 's/.*: //'), PM2"
`
}

const TOOLS = {
  php: `
if [ "$PM" = apt ]; then pkg php-cli php-fpm php-mysql php-pgsql php-sqlite3 php-mbstring php-xml php-curl php-zip php-gd php-intl php-bcmath
else
  pkg php-cli php-fpm php-mysqlnd php-pgsql php-pdo php-mbstring php-xml php-gd php-intl php-bcmath
  pkg php-zip || true
  # The panel (like Debian) runs PHP sites as www-data
  getent passwd www-data >/dev/null || useradd -r -s /sbin/nologin www-data
  sed -i -E 's/^(user|group) = .*/\\1 = www-data/' /etc/php-fpm.d/www.conf
  chgrp -R www-data /var/lib/php/session /var/lib/php/wsdlcache /var/lib/php/opcache 2>/dev/null
  systemctl enable php-fpm; systemctl restart php-fpm
fi`,
  composer: `
if [ "$PM" = apt ]; then pkg composer; else
  curl -fsSL https://getcomposer.org/installer -o /tmp/.ad-composer.php && php /tmp/.ad-composer.php --quiet --install-dir=/usr/bin --filename=composer; rm -f /tmp/.ad-composer.php
fi`,
  python3: 'if [ "$PM" = apt ]; then pkg python3 python3-venv python3-pip; else pkg python3 python3-pip; fi',
  go: 'if [ "$PM" = apt ]; then pkg golang-go; else pkg golang; fi',
  java: 'if [ "$PM" = apt ]; then pkg default-jdk maven; else pkg java-21-amazon-corretto-devel maven; fi',
  ruby: 'if [ "$PM" = apt ]; then pkg ruby-full ruby-bundler; else pkg ruby3.2 ruby3.2-devel ruby3.2-rubygem-bundler; fi'
}
TOOLS.bundle = TOOLS.ruby

/** Installs language runtimes the detected app needs (names as in the pipeline's toolchain check). */
export function installToolsScript(missing) {
  return HELPERS + [...new Set(missing.map((t) => TOOLS[t]).filter(Boolean))].join('\n')
}
