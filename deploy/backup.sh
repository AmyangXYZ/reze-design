#!/usr/bin/env bash
# The nightly database backup (cron, /etc/cron.d/reze). One dump of the whole
# database, encrypted, kept here (the last three) and sent to the reze-backups
# R2 bucket:
#   daily/reze-<date>.dump.age    every night
#   weekly/…                      Sundays too
#   monthly/…                     the 1st too
# The bucket's lifecycle rules delete daily/ after 30 days, weekly/ after 90
# and monthly/ after 365 (set once in the R2 dashboard, beside a 30-day lock).
#
# Encrypted to a public key (age): the box can write a backup but never read
# one back. The private key lives off the box, with the owner. The R2 token
# reaches only the reze-backups bucket, and that bucket's lock rule keeps every
# object for 30 days whoever asks to delete it, so a stolen box can neither
# read old backups nor wipe them.
#
# Restore, or the monthly check: deploy/restore-drill.sh, on a laptop.

set -euo pipefail
cd "$(dirname "$0")"
set -a; . ./backup.env; . ./db.env; set +a
: "${AGE_RECIPIENT:?backup.env needs AGE_RECIPIENT}"

DAY=$(date -u +%F)
OUT="backup/reze-$DAY.dump.age"
t0=$SECONDS
docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner \
  | age -r "$AGE_RECIPIENT" > "$OUT.part"
mv "$OUT.part" "$OUT"
ls -1t backup/reze-*.dump.age | tail -n +4 | xargs -r rm --

put() {
  docker run --rm -v "$PWD/backup:/backup:ro" \
    -e RCLONE_CONFIG_R2_TYPE=s3 -e RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
    -e RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_BACKUP_KEY_ID" -e RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_BACKUP_SECRET" \
    -e RCLONE_CONFIG_R2_ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com" -e RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true \
    rclone/rclone:1.69 copyto --s3-no-head "/backup/$(basename "$OUT")" "r2:$R2_BACKUP_BUCKET/$1/$(basename "$OUT")"
}
put daily
[ "$(date -u +%u)" = 7 ] && put weekly
[ "$(date -u +%d)" = 01 ] && put monthly
echo "$(date -u +%FT%TZ) backup $(du -h "$OUT" | cut -f1) in $((SECONDS - t0))s"
date -u +%s > backup/.last-ok
