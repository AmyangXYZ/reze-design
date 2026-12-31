#!/usr/bin/env bash
# Restores one backup (backup.sh's .dump.age) into a throwaway Postgres and
# prints every table's row count: the monthly check that backups really
# restore, and the first half of a real restore. Runs anywhere with Docker (a
# laptop, the box), and needs the backup's PRIVATE key, which only the owner
# has.
#
#   deploy/restore-drill.sh <reze-2027-01-31.dump.age> <age-key.txt> [--keep]
#
# Downloads are by hand (the R2 dashboard). --keep leaves the database running
# on 127.0.0.1:5439 (user reze, password drill) to look into; otherwise it is
# removed. A real restore then: pg_restore this file into the box's db.

set -euo pipefail
FILE="${1:?usage: restore-drill.sh <file.dump.age> <age-key.txt> [--keep]}"
KEY="${2:?the age private key file}"
KEEP="${3:-}"
NAME=reze-drill
# Git Bash on Windows: hand Docker C:/… paths, and leave /in, /key alone.
export MSYS_NO_PATHCONV=1
where() { (cd "$(dirname "$1")" && { pwd -W 2>/dev/null || pwd; }); }
DIR="$(where "$FILE")"
KDIR="$(where "$KEY")"

docker rm -f "$NAME" > /dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_USER=reze -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=reze \
  -p 127.0.0.1:5439:5432 postgres:18.7 > /dev/null
until docker exec "$NAME" pg_isready -U reze -d reze > /dev/null 2>&1; do sleep 1; done
sleep 2

t0=$SECONDS
# age is not in the postgres image: decrypt in a small one, restore in this one.
docker run --rm -v "$DIR:/in:ro" -v "$KDIR:/key:ro" alpine:3.22 sh -c \
  "apk add -q age > /dev/null && age -d -i /key/$(basename "$KEY") /in/$(basename "$FILE")" \
  | docker exec -i "$NAME" pg_restore -U reze -d reze --no-owner --exit-on-error
echo "restored in $((SECONDS - t0))s"

docker exec "$NAME" psql -U reze -d reze -tA -F ' ' -c "
  select table_schema || '.' || table_name,
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', table_schema, table_name), false, true, '')))[1]::text
    from information_schema.tables
   where table_schema in ('public', 'drizzle') and table_type = 'BASE TABLE'
   order by 1"

if [ "$KEEP" = --keep ]; then
  echo "kept: postgres://reze:drill@127.0.0.1:5439/reze  (docker rm -f $NAME when done)"
else
  docker rm -f "$NAME" > /dev/null
fi
