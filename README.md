# 책다리 · 중고 교재 거래 서비스

[![test](https://github.com/qkrzoo8/textbook-market/actions/workflows/test.yml/badge.svg)](https://github.com/qkrzoo8/textbook-market/actions/workflows/test.yml)

학생이 다 쓴 교재를 판매 등록하면, 다른 학생이 구매를 요청하고, 판매자가 한 명을 수락해 예약한 뒤 직거래 후 거래 완료를 기록하는 웹서비스입니다. (웹서비스설계 Term Project, 개인)

**핵심 흐름**: 판매 등록 → 구매 요청 → 판매자 수락(예약) → 거래 완료  
**핵심 규칙**: 예약된 교재는 새 요청을 받지 않음 · 수락은 판매자만 · 취소는 요청한 본인만 · 수락하면 다른 대기 요청은 같은 트랜잭션에서 자동 거절 · 거래 완료/판매 중지는 종료 상태

구매 요청마다 구매자와 판매자가 **쪽지**로 약속을 잡고(사이드바 **쪽지함**에 대화가 모이고 안 읽은 수가 보임), 판매자는 책 상태가 보이게 **사진**(최대 5장)을 올리거나 교재명으로 **실제 표지**를 찾아 붙일 수 있습니다.

자세한 상태전이도, 규칙표, ERD, API는 [docs/design.md](docs/design.md)에 있습니다.

## 사용 기술

| 구분 | 기술 |
| --- | --- |
| 화면 | Vue 3.5 + Vite 8 |
| 서버 | Node.js 22.13+ (24 권장), Express 5 |
| DB | SQLite (Node 내장 `node:sqlite`) |
| 인증 | JWT(HS256, jsonwebtoken), 비밀번호 scrypt 해시 |
| 테스트 | `node:test` (외부 테스트 라이브러리 없음) |

## 폴더 구조

```
backend-express/
  src/server.js       실행 진입점 (API + 빌드된 화면을 한 포트로 제공)
  src/app.js          라우트, 입력 검사, 오류 응답
  src/market.js       업무 규칙과 상태 전이 (핵심)
  src/db.js           스키마, 트랜잭션 헬퍼
  src/users.js        회원가입·로그인 (scrypt)
  src/auth.js         JWT 발급·검증, 관리자 확인
  src/idempotency.js  중복 등록 방지 (Idempotency-Key)
  scripts/seed.js     시연용 데이터
  seed/courses.csv    단과대학별 과목 목록
  src/courses.js      과목 검색·학과 목록
  src/messages.js     요청별 쪽지 (당사자만, 진행 중 요청만), 쪽지함·읽음 기록
  src/photos.js       교재 사진 (판매자만, 5MB·5장, 형식 검사)
  src/books.js        표지 찾기 (카카오 책 검색 → Google Books)
  test/               자동화 테스트
frontend-vue/src/
  api.js              API 호출, 세션
  ui.js               알림, 연타 방지, 해시 라우팅
  image.js            사진 올리기 전 크기 줄이기
  components/         목록·상세·등록·내 판매·내 요청·관리자 화면
docs/                 설계 문서, 배포 안내, 보고서(report.pdf)
deploy/               systemd 서비스 예시
```

## 로컬 실행

Node.js 22.13 이상이 필요합니다 (`node -v`).

```bash
# 1. 설치
npm run install:all

# 2. 환경변수
cp backend-express/.env.example backend-express/.env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
#   → 출력값을 .env 의 JWT_SECRET 에, SEED_PASSWORD 에는 시연 계정 비밀번호(8자 이상)를 넣습니다

# 3. DB 초기화 + 예시 데이터
npm run seed

# 4. 화면 빌드 후 서버 실행 → http://127.0.0.1:8000
npm run build
npm start
```

개발 중에는 서버(`npm run dev --prefix backend-express`)와 Vite 개발 서버(`npm run dev --prefix frontend-vue`, http://127.0.0.1:5173)를 따로 띄우면 화면 수정이 바로 반영됩니다. Vite가 `/api`를 8000번으로 프록시합니다.

## 환경변수 (`backend-express/.env`)

| 이름 | 설명 | 기본값 |
| --- | --- | --- |
| `JWT_SECRET` | JWT 서명 키, 64자리 16진수 (**필수, 저장소에 넣지 않음**) | - |
| `JWT_ISSUER` / `JWT_AUDIENCE` | JWT 발급자/대상 | `webservice-class` / `textbook-market` |
| `TOKEN_TTL` | 로그인 유지 시간(초) | `7200` |
| `DB_FILE` | SQLite 파일 경로 | `data/market.sqlite` |
| `HOST` / `PORT` | 서버 주소. 배포 시 `HOST=0.0.0.0` | `127.0.0.1` / `8000` |
| `SEED_PASSWORD` | `npm run seed`로 만드는 시연 계정의 공통 비밀번호 | - |
| `ACCESS_LOG` | 요청 기록 출력 (`0`이면 끔) | `1` |
| `KAKAO_REST_API_KEY` | 표지 찾기용 카카오 REST API 키. 비우면 Google Books만 사용. 사진 없는 기존 글에는 `npm run covers`로 표지를 붙임 | (비움) |
| `STATIC_DIR` | 빌드된 화면 위치 (보통 변경 불필요) | `../../frontend-vue/dist` |

## 단과대학·과목 데이터

- 분류: 첫 화면에서 교양 · 전공 · 일반선택을 먼저 고릅니다. 교양은 단과대학과 상관없이 한 목록으로 보고, 전공·일반선택만 단과대학을 고릅니다.
- 단과대학: `backend-express/src/db.js`의 `DEFAULT_COLLEGES` (전북대 기준 16개 + 공통·기타)
- 과목: `backend-express/seed/courses.csv` — `college,category,department,name` 형식. `category`는 `GENERAL`(교양) / `MAJOR`(전공) / `ELECTIVE`(일반선택)
- 서버를 시작할 때마다 CSV를 읽어 **없는 과목만** 추가합니다. 과목을 더 넣으려면 CSV에 줄을 추가하고 서버를 재시작하세요.
- 현재 CSV는 단과대학·학과별 대표 과목 358개로, 학교의 전체 교과목 목록은 아닙니다.

## DB 초기화와 예시 데이터

서버가 시작될 때 테이블이 없으면 자동으로 만듭니다. `npm run seed`는 DB가 비어 있을 때만 시연 데이터를 넣습니다.

- 계정: `admin@book.test`(관리자), `seller@book.test`(판매자), `buyer@book.test`, `buyer2@book.test` — 비밀번호는 `.env`의 `SEED_PASSWORD`
- 교재 4권: 판매중(요청 없음), 판매중(대기 요청 2건), 예약중, 거래완료

초기화: 서버를 멈추고 `rm backend-express/data/market.sqlite*` 후 `npm run seed`.

## 테스트

```bash
npm test
```

메모리 DB로 서버를 띄워 실제 HTTP 요청으로 검사합니다. 총 132개(17개 파일): 거래 흐름·권한·상태·중복·트랜잭션(20), 신고(10), 경계 상황(11), 알림(8), 후기(8), 쪽지·쪽지함(12), 사진(7), 표지 찾기(8), 회원가입·인증(6), 과목(7), 회원 관리(7), 찜(6), 목록 조회(6), 단과대학·구분(6), 로그인 시도 제한(4), 숨김(3), 내 정보(3).

| 범주 | 예시 |
| --- | --- |
| 정상 처리 | 등록 → 요청 → 수락 → 완료, 이력 4건 기록 |
| 인증·권한 위반 | 판매자가 아닌 사람의 수락·수정·삭제 403, 남의 요청 취소 403, 일반 회원 숨김 403 |
| 입력·상태 오류 | 필수값 누락·음수 가격 400, 취소된 요청 수락 409, 예약중 교재 요청 409, 완료된 거래 변경 409 |
| 중복 요청 | 같은 요청 5번 동시 전송 → 1건만 생성, 수락 2번 → 1번만 처리, 같은 Idempotency-Key 등록 → 1건 |
| 처리 도중 오류 | 수락·완료·신고 처리 중간에 고장 주입 → 요청·교재·이력·알림 모두 이전 상태 유지 |
| 운영·보안 | 로그인 5회 실패 시 429, 정지 회원 토큰 차단, 보안 헤더, 헬스 체크 |

### 화면 흐름 테스트 (선택)

실제 브라우저(Chrome)로 핵심 흐름을 따라가며 `e2e/screenshots/`에 캡처를 남깁니다. 서버를 띄우고 `npm run seed` 직후에 실행하세요.

```bash
cd e2e && npm install
SEED_PASSWORD=<시드 비밀번호> BASE_URL=http://127.0.0.1:8000 npm run flow
# Chrome 위치가 다르면 CHROME_PATH=/path/to/chrome 추가
```

### 보고서 PDF 만들기

`docs/report.md`를 고친 뒤 `cd e2e && npm install && npm run report` → `docs/report.pdf`

## 배포 (JCloud)

[docs/deploy-jcloud.md](docs/deploy-jcloud.md) 참고. 요약: Node 24 설치 → clone → `npm run install:all && npm run build` → `.env` 작성(`HOST=0.0.0.0`) → `npm run seed` → systemd로 실행 → 외부 브라우저에서 확인.

## 재사용한 코드

과제 2([jwt-board-vue-express](https://github.com/qkrzoo8/jwt-board-vue-express))를 출발점으로 가져왔습니다(첫 커밋). 재사용·변경·신규 구분은 보고서에 정리합니다.

- 그대로/조금 고쳐 재사용: JWT 발급·검증 구조(`auth.js`), 오류 형식(`errors.js`, `{code, message}`), 입력 검사 방식(`fields()` → `validate.js`), 프런트 `request()`·Bearer 헤더·401 처리(`api.js`), Vite 프록시 설정, 기본 스타일
- 교체: 고정 계정 2개 → DB 회원가입(scrypt), sql.js(메모리+파일 덮어쓰기) → `node:sqlite`(실제 트랜잭션)
- 새로 작성: 판매글·구매 요청·상태 전이·트랜잭션(`market.js`), 중복 방지(`idempotency.js`), 관리자 기능, 이력, 화면 전체, 테스트
