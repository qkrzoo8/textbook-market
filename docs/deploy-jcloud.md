# JCloud 배포 안내

서버 하나(Express)가 API와 빌드된 Vue 화면을 **같은 포트**에서 제공합니다. 그래서 JCloud에서는 포트 하나만 외부에 열면 됩니다. 화면은 `/api`를 상대 경로로 호출하므로 localhost 주소가 코드에 들어가 있지 않습니다.

## 0. 준비물

- JCloud 인스턴스 (Ubuntu 22.04/24.04 기준) 와 SSH 접속 정보
- 인스턴스의 외부 접속 주소와, 웹 서비스용으로 열린(포워딩된) 포트 번호
  - JCloud는 인스턴스마다 외부 포트가 내부 포트로 연결됩니다. 인스턴스 세부 정보의 **접속 주소** 표에서 **내부 포트 → 공인 포트** 대응을 확인하세요.

### 실제 배포한 인스턴스

| 항목 | 값 |
| --- | --- |
| 사양 | student.medium (vCPU 4, RAM 4GiB), ubuntu 24.04 |
| 내부 IP | 10.0.1.47 |
| SSH | 내부 7777 → `s.jedutools.io:11047` (`ssh -i 키파일.pem -p 11047 ubuntu@s.jedutools.io`) |
| 웹 서비스 | 내부 80 → `s.jedutools.io:21047` (`.env`의 `PORT=80`) |
| 그 외 열린 포트 | 443 → 31047, 3000 → 41047, 8080 → 51047 (사용 안 함) |

서비스 주소: **http://s.jedutools.io:21047/**

내부 80번은 1024 미만 포트라 일반 계정으로 열 수 없지만, systemd 서비스에 `AmbientCapabilities=CAP_NET_BIND_SERVICE`를 넣어 root 없이 실행합니다.

## 빠른 방법: 배포 스크립트

```bash
git clone https://github.com/qkrzoo8/textbook-market.git
cd textbook-market
bash deploy/setup.sh      # Node 설치(필요 시) → 설치 → 테스트 → 빌드 → .env 생성 → 시드 → systemd 등록
```

이후 코드 업데이트는 `bash deploy/update.sh`. 아래는 스크립트가 하는 일을 손으로 하는 방법입니다.

## 1. Node.js 설치 (22.13 이상, 24 권장)

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs git
node -v   # v24.x 확인
```

## 2. 코드 받기와 빌드

```bash
cd ~
git clone https://github.com/qkrzoo8/textbook-market.git
cd textbook-market
npm run install:all
npm run build          # frontend-vue/dist 생성
npm test               # 핵심 규칙 테스트 (선택)
```

## 3. 환경변수 (.env)

```bash
cd ~/textbook-market/backend-express
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # 출력값을 JWT_SECRET에
nano .env
```

`.env`에서 바꿀 값:

```
JWT_SECRET=<위에서 만든 64자리 값>
HOST=0.0.0.0
PORT=8000
SEED_PASSWORD=<시연 계정 공통 비밀번호>
```

`.env`는 `.gitignore`에 있어 저장소에 올라가지 않습니다. 시연 계정 비밀번호는 LMS 제출란에만 적습니다.

### 표지 찾기용 카카오 키 (선택)

[developers.kakao.com](https://developers.kakao.com) → 내 애플리케이션 → 애플리케이션 추가 → 앱 키(플랫폼 키)의 **REST API 키**를 복사한 뒤, 서버에서:

```bash
cd ~/textbook-market/backend-express
echo 'KAKAO_REST_API_KEY=<복사한 키>' >> .env
sudo systemctl restart textbook-market
```

이미 올라와 있는 글(시드 교재 포함) 중 사진이 없는 글에는 `npm run covers`로 표지를 한 번에 붙일 수 있습니다. 사진이 있는 글은 건드리지 않고, 다시 실행해도 안전합니다.

키가 없으면 Google Books만으로 찾습니다(호출 한도가 작아 가끔 결과가 비거나 실패할 수 있음). 키는 저장소·채팅에 올리지 않습니다.

## 4. DB 초기화와 예시 데이터

```bash
npm run seed
```

`data/market.sqlite`가 만들어지고 아래 계정과 여러 상태(판매중·대기 요청 2건·예약중·거래완료)의 교재가 들어갑니다.

| 역할 | 이메일 |
| --- | --- |
| 관리자 | admin@book.test |
| 판매자 | seller@book.test |
| 구매자 1 | buyer@book.test |
| 구매자 2 | buyer2@book.test |

처음부터 다시 만들려면 서버를 멈춘 뒤 `rm data/market.sqlite*` 후 다시 `npm run seed`.

## 5. 서버 실행 (재부팅해도 자동 실행)

```bash
sudo cp ~/textbook-market/deploy/textbook-market.service /etc/systemd/system/
sudo nano /etc/systemd/system/textbook-market.service   # User, WorkingDirectory 확인 (whoami, pwd)
sudo systemctl daemon-reload
sudo systemctl enable --now textbook-market
systemctl status textbook-market     # active (running) 확인
journalctl -u textbook-market -f     # 로그 보기
```

빠르게 확인만 할 때는 `npm start`로 실행해도 됩니다(SSH를 끊으면 종료됨).

방화벽(ufw)을 켜 두었다면: `sudo ufw allow 8000/tcp`

## 6. 외부 접속 확인 (중요)

1. 인스턴스 안에서: `curl http://127.0.0.1:8000/api/health` → `{"status":"ok"}`
2. **내 컴퓨터 브라우저(학교 밖 네트워크면 더 좋음)**에서 `http://<JCloud 외부 주소>:<외부 포트>/` 접속
3. 구매자로 로그인 → 판매중 교재에 구매 요청 → 판매자로 로그인 → 수락 → 거래 완료까지 진행
4. 브라우저 개발자도구 Network 탭에서 요청 주소가 `localhost`가 아니라 배포 주소의 `/api/...`인지 확인

## 7. 코드 업데이트

```bash
cd ~/textbook-market && git pull && npm run install:all && npm run build
sudo systemctl restart textbook-market
```

## 8. 로그와 백업

- 요청 기록: `journalctl -u textbook-market -f` (방법·경로·상태 코드·처리 시간)
- 백업: `bash deploy/backup.sh` → `backups/market-날짜.sqlite` (서버를 멈추지 않아도 됨, 최근 14개 보관)
- 매일 자동 백업: `crontab -e`에 `0 3 * * * bash ~/textbook-market/deploy/backup.sh`
- 복구: 서버를 멈추고 백업 파일을 `backend-express/data/market.sqlite`로 복사한 뒤 다시 시작

## 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| `JWT_SECRET은 64자리 16진수여야 합니다` | `.env`의 JWT_SECRET 길이 |
| 인스턴스 안 curl은 되는데 외부에서 안 열림 | `.env`의 `HOST=0.0.0.0`, JCloud 포트 포워딩/보안 그룹, ufw |
| 화면 대신 `API 경로가 없습니다` | `npm run build`를 했는지 (`frontend-vue/dist` 존재) |
| `node:sqlite` 관련 오류 | `node -v`가 22.13 이상인지 |
