#!/usr/bin/env bash
# Every five minutes (cron): is the site answering, is the disk filling, did
# last night's backup run? Mails the first admin through Resend when one turns
# bad, at most once an hour per problem, and once when it is fine again.
# The box itself going down can't be reported from it: no outside monitor
# is set up (the owner's choice for now).

set -uo pipefail
cd "$(dirname "$0")"
set -a; . ./app.env; set +a
TO="${ADMIN_EMAILS%%,*}"
mkdir -p .alerts

alert() { # name, bad?, message
  local mark=".alerts/$1"
  if [ "$2" = 1 ]; then
    if [ ! -e "$mark" ] || [ $(( $(date +%s) - $(stat -c %Y "$mark") )) -ge 3600 ]; then
      mail "reze.design: $3" && touch "$mark"
    fi
  elif [ -e "$mark" ]; then
    mail "reze.design: fine again ($1)" && rm -f "$mark"
  fi
}
mail() {
  echo "$(date -u +%FT%TZ) $1"
  [ -n "${RESEND_API_KEY:-}" ] && [ -n "$TO" ] || return 0
  curl -fsS -o /dev/null https://api.resend.com/emails \
    -H "Authorization: Bearer $RESEND_API_KEY" -H "Content-Type: application/json" \
    -d "{\"from\":\"Reze Design <login@auth.reze.one>\",\"to\":[\"$TO\"],\"subject\":\"$1\",\"text\":\"$1\n\nFrom check.sh on $(hostname).\"}"
}

ok=0; for _ in 1 2 3; do curl -fsS -o /dev/null --max-time 10 http://127.0.0.1/api/health && { ok=1; break; }; sleep 10; done
alert health $((1 - ok)) "the site is not answering /api/health"

used=$(df --output=pcent / | tail -1 | tr -dc 0-9)
alert disk $(( used >= 85 ? 1 : 0 )) "the disk is ${used}% full"

last=$(cat backup/.last-ok 2>/dev/null || echo 0)
alert backup $(( $(date +%s) - last > 30 * 3600 ? 1 : 0 )) "no database backup for over 30 hours"
