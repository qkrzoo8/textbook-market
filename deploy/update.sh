#!/usr/bin/env bash
# 코드 업데이트: 최신 코드 받기 → 설치 → 테스트 → 빌드 → 재시작.  bash deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
git pull --ff-only
npm run install:all
npm test
npm run build
sudo systemctl restart textbook-market
sleep 2
PORT="$(grep -E '^PORT=' backend-express/.env | cut -d= -f2)"
curl -fsS "http://127.0.0.1:${PORT:-8000}/api/health" && echo " ✅ 재시작 완료 ($(git rev-parse --short HEAD))"
