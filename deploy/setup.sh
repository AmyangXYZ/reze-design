#!/usr/bin/env bash
# Turns a fresh Ubuntu 24.04 box into the site's server. Run once, as root,
# from a copy of this folder (deploy/) on the box:
#
#   scp -r deploy root@<box>:/root/deploy
#   ssh root@<box> 'DEPLOY_PUBKEY="ssh-ed25519 AAAA… github-deploy" bash /root/deploy/setup.sh'
#
# Safe to run again: every step checks before it changes anything.
#
# What it does:
#   - security updates on their own, a 2 GB swap file, the clock in UTC;
#   - SSH by key only (no passwords), fail2ban, a firewall letting in 22 only
#     (the site itself arrives through the Cloudflare tunnel, which dials out);
#   - Docker with capped logs, and the docker-rollout plugin;
#   - two stacks, /srv/reze (production) and /srv/reze-dev (dev.reze.design),
#     each with this folder's compose.yml, Caddyfile and scripts and its own
#     env files to fill in (mode 640, root:deploy);
#   - the `deploy` user, whose one key may only run deploy.sh;
#   - cron: the nightly backup and the five-minute check.
#
# Your own SSH key must already be in root's authorized_keys (Vultr puts it
# there when the box is made with it), or this locks you out.

set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
SRV=/srv/reze
ROLLOUT_VERSION=v0.14

[ -s /root/.ssh/authorized_keys ] || { echo "root has no authorized SSH key: add yours first, or this locks you out" >&2; exit 1; }

echo "== packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
apt-get install -yq ca-certificates curl gnupg fail2ban unattended-upgrades ufw age cron
dpkg-reconfigure -f noninteractive unattended-upgrades
timedatectl set-timezone UTC

echo "== swap"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
sysctl -q vm.swappiness=10
echo 'vm.swappiness=10' > /etc/sysctl.d/90-reze.conf

echo "== ssh: keys only"
cat > /etc/ssh/sshd_config.d/10-reze.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
X11Forwarding no
EOF
sshd -t
systemctl reload ssh

echo "== firewall: 22 in, everything out"
# Docker publishes ports past ufw, which is why every port in compose.yml is
# bound to 127.0.0.1: nothing but SSH answers from outside.
ufw --force default deny incoming
ufw --force default allow outgoing
ufw allow 22/tcp
ufw --force enable
systemctl enable --now fail2ban

echo "== docker"
if ! command -v docker > /dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
cat > /etc/docker/daemon.json <<'EOF'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
EOF
systemctl restart docker
install -d /usr/local/lib/docker/cli-plugins
curl -fsSL -o /usr/local/lib/docker/cli-plugins/docker-rollout \
  "https://raw.githubusercontent.com/wowu/docker-rollout/$ROLLOUT_VERSION/docker-rollout"
chmod +x /usr/local/lib/docker/cli-plugins/docker-rollout
docker rollout --version

id deploy > /dev/null 2>&1 || useradd -m -s /bin/bash deploy
usermod -aG docker deploy

# One stack: a folder with the compose file, its scripts, its env files and
# its database. Production and staging (dev.reze.design) are two of these,
# apart in everything: their own Postgres, proxy, tunnel and ports.
stack() { # dir, name, proxy port, database port
  local dir=$1
  echo "== $dir"
  install -d -m 755 "$dir" "$dir/static"
  install -d -m 700 "$dir/backup"
  for f in compose.yml Caddyfile deploy.sh backup.sh check.sh; do install -m 755 "$HERE/$f" "$dir/$f"; done
  chmod 644 "$dir/compose.yml" "$dir/Caddyfile"
  for f in app db cloudflared backup; do
    [ -e "$dir/$f.env" ] || install -m 600 "$HERE/$f.env.example" "$dir/$f.env"
  done
  # The stack's own settings; deploy.sh only ever changes IMAGE and TAG here.
  touch "$dir/.env"
  grep -q '^STACK=' "$dir/.env" || echo "STACK=$2" >> "$dir/.env"
  grep -q '^HTTP_BIND=' "$dir/.env" || echo "HTTP_BIND=127.0.0.1:$3" >> "$dir/.env"
  grep -q '^DB_BIND=' "$dir/.env" || echo "DB_BIND=127.0.0.1:$4" >> "$dir/.env"
  # The database under the stack's folder, not in a Docker volume.
  grep -q '^PGDATA_DIR=' "$dir/.env" || echo "PGDATA_DIR=$dir/pgdata" >> "$dir/.env"
  # Only what deploy.sh writes is the deploy user's; never pgdata, which
  # belongs to Postgres's own user.
  chown deploy:deploy "$dir" "$dir/.env" "$dir/compose.yml" "$dir/Caddyfile" "$dir"/*.sh
  chown -R deploy:deploy "$dir/static"
  chown root:root "$dir/backup"
  # compose, run by the deploy user, reads the env files: the group may read
  # them, nobody else.
  chown root:deploy "$dir"/*.env && chmod 640 "$dir"/*.env
}
stack "$SRV" reze 80 5432
stack "$SRV-dev" reze-dev 8080 5433

echo "== the deploy key"
if [ -n "${DEPLOY_PUBKEY:-}" ]; then
  install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
  echo "command=\"$SRV/deploy.sh\",no-port-forwarding,no-agent-forwarding,no-pty,no-X11-forwarding $DEPLOY_PUBKEY" > /home/deploy/.ssh/authorized_keys
  chown deploy:deploy /home/deploy/.ssh/authorized_keys
  chmod 600 /home/deploy/.ssh/authorized_keys
fi

echo "== cron"
cat > /etc/cron.d/reze <<EOF
# Production only: the nightly backup (03:17 UTC, a quiet hour in China and
# the US) and the five-minute check. Staging's data is a copy.
17 3 * * * root $SRV/backup.sh >> /var/log/reze-backup.log 2>&1
*/5 * * * * root $SRV/check.sh >> /var/log/reze-check.log 2>&1
EOF

cat <<EOF

Done. Still by hand, in $SRV (production) and $SRV-dev (dev.reze.design):
  1. Fill app.env, db.env and cloudflared.env in each (a tunnel each), and
     backup.env in $SRV. Staging's app.env says https://dev.reze.design.
  2. As deploy: docker login ghcr.io (a token that can only read packages).
  3. The first deploys: sudo -u deploy $SRV/deploy.sh dev <sha>, then <sha>.
  4. In each: docker compose --profile box up -d cloudflared
EOF
