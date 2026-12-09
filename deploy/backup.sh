#!/usr/bin/env bash
# SQLite DB 백업. 서버를 멈추지 않고 일관된 사본을 만든다 (VACUUM INTO).
# 사용: bash deploy/backup.sh            → backups/market-YYYYmmdd-HHMMSS.sqlite
# 매일 새벽 3시 자동 백업 예: crontab -e 에  0 3 * * * bash ~/textbook-market/deploy/backup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB_FILE="$(grep -E '^DB_FILE=' backend-express/.env 2>/dev/null | cut -d= -f2 || true)"
DB_FILE="${DB_FILE:-data/market.sqlite}"
# 상대 경로는 backend-express 기준
case "$DB_FILE" in /*) DB="$DB_FILE" ;; *) DB="backend-express/$DB_FILE" ;; esac
[ -f "$DB" ] || { echo "DB 파일이 없습니다: $DB"; exit 1; }
mkdir -p backups
OUT="backups/market-$(date +%Y%m%d-%H%M%S).sqlite"
node --disable-warning=ExperimentalWarning -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
db.exec("VACUUM INTO '" + process.argv[2].replace(/'/g, "''") + "'");
' "$DB" "$OUT"
echo "백업 완료: $OUT"
# 최근 14개만 남긴다
ls -1t backups/market-*.sqlite | tail -n +15 | xargs -r rm --
