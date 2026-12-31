#!/usr/bin/env bash
# One deploy on the box: the image for a commit, its migrations, then the app
# swapped for it with no dropped request. A rollback is the same with an older
# sha. Lives at /srv/reze/deploy.sh beside compose.yml.
#
# Run by GitHub Actions as the `deploy` user, whose one key in
# ~deploy/.ssh/authorized_keys is pinned to this script:
#   command="/srv/reze/deploy.sh",no-port-forwarding,no-agent-forwarding,no-pty,no-X11-forwarding ssh-ed25519 AAAA… github-deploy
# so "<sha>" or "dev <sha>" arrives as SSH_ORIGINAL_COMMAND. By hand:
# ./deploy.sh <sha>, or ./deploy.sh dev <sha>.
#
# Needs: docker compose, the docker-rollout plugin, and `docker login ghcr.io`
# done once for the deploy user (a token that can only read packages).

set -euo pipefail

# "<sha>" deploys production (/srv/reze), "dev <sha>" staging (/srv/reze-dev,
# dev.reze.design). Both stacks keep their own copy of this script; the
# deploy key's forced command is production's, which hands staging over.
read -r -a ARGS <<< "${*:-${SSH_ORIGINAL_COMMAND:-}}"
if [ "${ARGS[0]:-}" = dev ]; then
  cd /srv/reze-dev
  SHA="${ARGS[1]:-}"
else
  cd "$(dirname "$0")"
  SHA="${ARGS[0]:-}"
fi
if ! [[ "$SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "usage: deploy.sh [dev] <full 40-character commit sha>" >&2
  exit 2
fi

exec 9>.deploy.lock
flock -n 9 || { echo "another deploy is running" >&2; exit 1; }

# compose reads IMAGE and TAG from .env, so a restart or reboot keeps this one.
IMAGE="ghcr.io/amyangxyz/reze-design"
PREV="$(sed -n 's/^TAG=//p' .env 2>/dev/null || true)"
# Only IMAGE and TAG change: the rest of .env (STACK, the ports, PGDATA_DIR)
# is the stack's own and must survive every deploy.
set_tag() {
  { grep -Ev '^(IMAGE|TAG)=' .env 2>/dev/null || true; printf 'IMAGE=%s\nTAG=%s\n' "$IMAGE" "$1"; } > .env.next
  mv .env.next .env
}
echo "deploying ${SHA:0:7} (was ${PREV:0:7})"
docker pull -q "$IMAGE:$SHA"
set_tag "$SHA"

# Keep this build's static files beside every earlier build's, before any
# page names them: Caddy serves them from here, so a tab opened on an older
# build still finds its chunks. Hashed names never collide, so -n leaves a file
# already there untouched (never rewritten while it is being served); every
# file this build has is then dated now, so the sweep below only takes files
# no build has carried for 30 days.
mkdir -p static
docker run --rm --user 0 --entrypoint sh -v "$PWD/static:/out" "$IMAGE:$SHA" -c \
  'cp -rn /app/.next/static/. /out/ && cd /app/.next/static && find . -type f -exec sh -c "for f; do touch -c /out/\$f; done" _ {} +'
find static -type f -mtime +30 -delete
find static -mindepth 1 -type d -empty -delete

# Migrations first: they must suit the app still running (add, don't drop).
if ! docker compose run --rm migrate; then
  [ -n "$PREV" ] && set_tag "$PREV"
  echo "migration failed; still on ${PREV:0:7}" >&2
  exit 1
fi

# Starts the new container beside the old, waits for its health check, then
# stops the old one. Caddy retries anything that meets it on the way out.
if ! docker rollout app; then
  [ -n "$PREV" ] && set_tag "$PREV"
  echo "rollout failed; still on ${PREV:0:7}" >&2
  exit 1
fi

echo "$(date -u +%FT%TZ) $SHA" >> deploys.log
docker image prune -af --filter "until=168h" > /dev/null || true
echo "live: ${SHA:0:7}"
