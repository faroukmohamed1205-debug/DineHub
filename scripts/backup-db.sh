#!/usr/bin/env bash
# Nightly PostgreSQL backup for DineHub.
#
# Usage:
#   DATABASE_URL=postgresql://user:pass@host:5432/dinehub bash scripts/backup-db.sh
#
# Environment:
#   DATABASE_URL    required, the database to dump
#   BACKUP_DIR      optional, default /var/backups/dinehub
#   RETENTION_DAYS  optional, default 14; older dumps are deleted
#
# The dump is plain SQL, compressed. Keep the key material (JWT_SECRET,
# PII_KEY) with the backups: without PII_KEY the encrypted customer columns in
# the dump cannot be read back.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL to the database you want to back up}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/dinehub}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="${BACKUP_DIR}/dinehub-${STAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

echo "Dumping to ${FILE}"
pg_dump --no-owner --no-privileges "$DATABASE_URL" | gzip -9 > "$FILE"

gzip -t "$FILE"
echo "Verified $(du -h "$FILE" | cut -f1) dump"

find "$BACKUP_DIR" -name 'dinehub-*.sql.gz' -type f -mtime "+${RETENTION_DAYS}" -delete
