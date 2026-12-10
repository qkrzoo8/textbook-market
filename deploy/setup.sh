#!/usr/bin/env bash
# JCloud(Ubuntu) 첫 배포 스크립트. 저장소를 clone 한 폴더에서 실행:  bash deploy/setup.sh
# 하는 일: Node 확인 → 의존성 설치 → 테스트 → 화면 빌드 → .env 생성(없을 때) → 시드 → systemd 등록
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"

need_node() {
  local v
  v="$(node -v 2>/dev/null | sed 's/v//; s/\..*//')" || true
  [ -n "${v:-}" ] && [ "$v" -ge 22 ]
}
if ! need_node; then
  echo "▶ Node.js 24 설치 (sudo 필요)"
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "▶ Node $(node -v)"

echo "▶ 의존성 설치"
npm run install:all

echo "▶ 테스트"
npm test

echo "▶ 화면 빌드"
npm run build

ENV_FILE="$ROOT/backend-express/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "▶ .env 생성"
  read -rsp "시연 계정 공통 비밀번호(8자 이상): " SEED_PW; echo
  [ "${#SEED_PW}" -ge 8 ] || { echo "8자 이상이어야 합니다."; exit 1; }
  read -rp "서버 포트 (외부에서 이 인스턴스의 80번으로 들어오면 80) [8000]: " PORT; PORT="${PORT:-8000}"
  cat > "$ENV_FILE" <<ENV
JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
JWT_ISSUER=webservice-class
JWT_AUDIENCE=textbook-market
TOKEN_TTL=7200
DB_FILE=data/market.sqlite
HOST=0.0.0.0
PORT=$PORT
SEED_PASSWORD=$SEED_PW
ENV
  chmod 600 "$ENV_FILE"
else
  echo "▶ .env 가 이미 있어 그대로 사용"
fi

echo "▶ 시연 데이터"
npm run seed

echo "▶ systemd 서비스 등록"
SERVICE=/etc/systemd/system/textbook-market.service
sed -e "s#^User=.*#User=$(whoami)#" \
    -e "s#^WorkingDirectory=.*#WorkingDirectory=$ROOT/backend-express#" \
    -e "s#^ExecStart=.*#ExecStart=$(command -v npm) start#" \
    deploy/textbook-market.service | sudo tee "$SERVICE" > /dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now textbook-market
sleep 2
PORT_NOW="$(grep -E '^PORT=' "$ENV_FILE" | cut -d= -f2)"
if curl -fsS "http://127.0.0.1:${PORT_NOW:-8000}/api/health" > /dev/null; then
  echo "✅ 서버 실행 중: 내부 http://127.0.0.1:${PORT_NOW:-8000}"
  echo "   외부 접속은 JCloud 포트 포워딩 주소로 확인하세요."
else
  echo "❌ 상태 확인 실패. journalctl -u textbook-market -n 50 으로 로그를 보세요."
  exit 1
fi
