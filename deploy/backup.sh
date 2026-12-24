#!/usr/bin/env bash
# Nightly backup on the server (PORT_PLAN.md phase 9). Run from cron in the checkout:
#   0 3 * * *  cd /srv/origin && BACKUP_DEST=/mnt/backup-disk/origin deploy/backup.sh >> /var/log/origin-backup.log 2>&1
#
# 1. A snapshot of the database into storage/backups (the same file the admin download button makes).
# 2. A copy of all of storage/ to a second disk: receipt and menu photos are not in the snapshots.
set -euo pipefail

: "${BACKUP_DEST:?set BACKUP_DEST to a folder on the second disk}"
cd "$(dirname "$0")/.."

docker compose exec -T app npm run --silent backup:snapshot
mkdir -p "$BACKUP_DEST"
rsync -a storage/ "$BACKUP_DEST/storage/"
echo "backup ok $(date -Iseconds)"
