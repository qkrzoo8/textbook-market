# 책다리: 중고 교재 거래 서비스

웹서비스설계 Term Project 보고서 · 개인 프로젝트

| 항목 | 내용 |
| --- | --- |
| 학번 / 이름 | 202412941 / 박주연 |
| GitHub | https://github.com/qkrzoo8/textbook-market |
| 제출 커밋 SHA | (제출 직전 커밋으로 기입) |
| JCloud 주소 | (배포 후 기입) |
| 시연 영상 | (업로드 후 기입) |
| 기술 | Vue 3 · Vite / Node.js 24 · Express 5 / SQLite(node:sqlite) / JWT · scrypt |

## 01. 서비스 소개와 범위

### 해결할 문제

학기가 끝나면 다 쓴 전공·교양 교재가 그대로 남고, 새 학기에는 같은 책을 새로 사야 합니다. 학교 커뮤니티 게시판에 "팝니다" 글을 올리는 방식은 ① 어느 단과대학·과목 책인지 찾기 어렵고 ② 여러 사람이 동시에 "살게요"라고 해서 누가 사는지 정리되지 않으며 ③ 거래가 끝났는지 글만 보고는 알 수 없습니다.

**책다리**는 "학생이 다 쓴 교재를 판매 등록하면, 다른 학생이 구매를 요청하고, 판매자가 한 명을 골라 예약한 뒤 직거래 후 거래 완료를 기록하는 서비스"입니다.

### 사용자

| 사용자 | 하는 일 |
| --- | --- |
| 방문자 | 단과대학 → 교양/전공/일반선택 순으로 교재를 찾아봄 (로그인 없이) |
| 회원(판매자) | 교재 등록·수정, 받은 요청 수락·거절, 예약 해제, 거래 완료 |
| 회원(구매자) | 구매 요청·취소, 찜, 거래 완료 후 후기 |
| 관리자 | 신고 처리(글 숨김), 회원 정지, 운영 현황 확인 |

판매자와 구매자는 별도 역할이 아니라 **데이터 소유권**(교재의 `seller_id`, 요청의 `buyer_id`)으로 구분합니다.

### 핵심 흐름

판매 등록 → 구매 요청 → 판매자 수락(예약) → 거래 완료

### 구현한 기능

| 구분 | 기능 |
| --- | --- |
| 핵심 흐름 | 판매 등록·수정·삭제·판매 중지, 구매 요청·취소, 수락·거절, 예약 해제, 거래 완료, 진행 기록(이력) |
| 분류·조회 | 전북대 단과대학 16개 + 공통, 교양/전공/일반선택, 학과·과목(대표 과목 358개), 검색, 가격 범위, 정렬, 페이지 |
| 신뢰 | 거래 완료 후 후기·판매자 평점, 신고 → 관리자 처리 |
| 편의 | 알림(요청·수락·거절·완료·가격 인하 등), 찜, 내 정보(이름·비밀번호 변경) |
| 관리 | 관리자 현황 통계, 신고함, 판매글 숨김, 회원 정지 |
| 보안·일관성 | scrypt 비밀번호 해시, JWT, 서버 권한 검사, 트랜잭션, 중복 요청 방지, 로그인 시도 제한 |
| 검증·운영 | API 자동화 테스트 87개, 실제 브라우저 흐름 테스트, GitHub Actions, JCloud 배포 스크립트 |

### 구현하지 않은 기능

- 채팅·결제·사진 업로드: 학내 직거래를 전제로 하고, 요청 메시지(300자)로 약속을 잡습니다.
- 구매자의 거래 완료 확인 단계: 완료는 판매자가 기록하고, 대신 구매자 후기로 신뢰를 보완합니다.
- 실시간 알림 푸시: 30초마다 안 읽은 알림 수를 확인합니다.
- 전북대 전체 교과목 목록: 학과 홈페이지마다 형식이 달라 대표 과목만 넣고, CSV로 확장할 수 있게 했습니다.

## 02. 설계

자세한 표와 전체 API 목록은 저장소의 `docs/design.md`에 있습니다. 여기서는 핵심만 정리합니다.

### 2-1. 핵심 상태전이도

**판매글 (listings.status)**

```mermaid
stateDiagram-v2
    [*] --> ON_SALE: 판매 등록
    ON_SALE --> RESERVED: 요청 수락 (판매자)
    RESERVED --> ON_SALE: 예약 해제 (판매자) / 예약 취소 (구매자)
    RESERVED --> SOLD: 거래 완료 (판매자)
    ON_SALE --> WITHDRAWN: 판매 중지 (판매자)
    SOLD --> [*]
    WITHDRAWN --> [*]
```

**구매 요청 (purchase_requests.status)**

```mermaid
stateDiagram-v2
    [*] --> PENDING: 구매 요청
    PENDING --> ACCEPTED: 수락 (판매자)
    PENDING --> REJECTED: 거절 / 다른 요청 수락 / 판매 중지
    PENDING --> CANCELED: 취소 (구매자 본인)
    ACCEPTED --> COMPLETED: 거래 완료
    ACCEPTED --> CANCELED: 예약 취소 (구매자 본인)
    ACCEPTED --> REJECTED: 예약 해제 (판매자)
```

`SOLD`, `WITHDRAWN`, `REJECTED`, `CANCELED`, `COMPLETED`는 종료 상태이며 어떤 API로도 바꿀 수 없습니다. 두 번째 흐름으로 **신고**(`OPEN` → `RESOLVED`(글 숨김) / `DISMISSED`)가 있습니다.

### 2-2. 상태 변경의 주체와 조건

서버는 모든 변경에서 **인증 → 존재·공개 여부 → 권한 → 상태·조건 → 저장** 순서로 검사합니다(`backend-express/src/market.js`).

| 행동 | 실행 주체 | 허용 조건 | 한 트랜잭션에서 함께 바뀌는 것 | 거절 |
| --- | --- | --- | --- | --- |
| 구매 요청 | 판매자가 아닌 회원 | 교재 `ON_SALE`, 숨김 아님, 내 진행 중 요청 없음 | 요청, 이력, 판매자 알림 | 403 / 409 |
| 수락 | 판매자 | 요청 `PENDING`, 교재 `ON_SALE` | 요청 `ACCEPTED`, 교재 `RESERVED`, **다른 대기 요청 `REJECTED`**, 이력, 알림 | 403 / 409 |
| 거절 | 판매자 | 요청 `PENDING` | 요청, 이력, 알림 | 403 / 409 |
| 취소 | 요청한 구매자 | 요청 `PENDING` 또는 `ACCEPTED` | 요청 `CANCELED`, (예약이었다면) 교재 `ON_SALE` | 403 / 409 |
| 예약 해제 | 판매자 | 교재 `RESERVED` | 수락 요청 `REJECTED`, 교재 `ON_SALE` | 403 / 409 |
| 거래 완료 | 판매자 | 교재 `RESERVED` | 요청 `COMPLETED`, 교재 `SOLD`, 알림 | 403 / 409 |
| 수정 | 판매자 | 교재 `ON_SALE` (예약 후 조건 변경 방지) | 교재, 이력, (가격 인하 시) 찜한 사람 알림 | 403 / 409 |
| 삭제 | 판매자 | `ON_SALE` + 요청 기록 0건 | 교재·이력 삭제 | 409 `HAS_REQUESTS` → 판매 중지 안내 |
| 판매 중지 | 판매자 | 교재 `ON_SALE` | 교재 `WITHDRAWN`, 대기 요청 전부 `REJECTED` | 403 / 409 |
| 후기 | 거래한 구매자 | 요청 `COMPLETED`, 후기 없음 | 후기 | 403 / 409 |
| 신고 처리 | 관리자 | 신고 `OPEN` | 같은 글 신고 전부 `RESOLVED`, 글 숨김, 판매자 알림 | 403 / 409 |
| 회원 정지 | 관리자 | 대상이 관리자·본인 아님 | 정지, 대상의 대기 요청 취소, 판매중 글 숨김 | 403 / 409 |

**삭제 대신 비활성화**: 구매 요청이 한 번이라도 있었던 교재를 지우면 구매자의 요청 기록이 사라지므로, 이 경우 삭제를 거절하고 판매 중지(`WITHDRAWN`)를 안내합니다.

### 2-3. ERD

```mermaid
erDiagram
    users ||--o{ listings : "판매"
    users ||--o{ purchase_requests : "요청"
    colleges ||--o{ listings : "분류"
    colleges ||--o{ courses : "개설"
    listings ||--o{ purchase_requests : "받음"
    listings ||--o{ listing_events : "이력"
    purchase_requests ||--o| reviews : "후기"
    listings ||--o{ reports : "신고됨"
    users ||--o{ notifications : "받음"
    users ||--o{ favorites : "찜"
    listings ||--o{ favorites : "찜됨"
```

| 테이블 | 핵심 컬럼과 제약 |
| --- | --- |
| users | email UNIQUE, password_salt/hash(scrypt), role USER·ADMIN, suspended |
| listings | seller_id, college_id, category GENERAL·MAJOR·ELECTIVE, price 0~1,000,000 CHECK, status CHECK, hidden |
| purchase_requests | status CHECK, **부분 UNIQUE (listing_id, buyer_id) WHERE status IN (PENDING, ACCEPTED)**, **부분 UNIQUE (listing_id) WHERE status = ACCEPTED** |
| reviews | request_id UNIQUE, rating 1~5 CHECK |
| reports | 부분 UNIQUE (listing_id, reporter_id) WHERE status = OPEN |
| listing_events | 누가·언제·무엇을 바꿨는지 (상세 화면 "진행 기록") |
| idempotency_keys | (user_id, key) PK — 같은 등록 요청 재전송 방지 |
| colleges / courses | 단과대학, 과목(단과대학·구분·학과·과목명 UNIQUE) |
| notifications, favorites, login_failures | 알림, 찜((user_id, listing_id) PK), 로그인 실패 기록 |

### 2-4. 주요 API

| 메서드 | 경로 | 역할 |
| --- | --- | --- |
| POST | `/api/auth/signup`, `/api/auth/login` | 회원가입(201)·로그인, JWT 발급 |
| GET | `/api/colleges`, `/api/courses` | 단과대학별 판매중 수, 과목 검색 |
| GET | `/api/listings?college=&category=&course=&q=&sort=&page=` | 목록 (전체 개수는 `X-Total-Count` 헤더) |
| POST·PUT·DELETE | `/api/listings`, `/api/listings/:id` | 등록(`Idempotency-Key` 지원)·수정·삭제 |
| POST | `/api/listings/:id/requests` | 구매 요청 |
| POST | `/api/requests/:id/accept` · `reject` · `cancel` | 수락·거절·취소 |
| POST | `/api/listings/:id/release` · `complete` · `withdraw` | 예약 해제·거래 완료·판매 중지 |
| POST | `/api/requests/:id/review`, `/api/listings/:id/reports` | 후기, 신고 |
| GET·PATCH·POST | `/api/admin/...` | 통계, 신고 처리, 숨김, 회원 정지 (관리자만) |

오류는 모두 `{ "code", "message" }` 형식이고, 400 입력 / 401 인증 / 403 권한 / 404 없음(숨김 포함) / 409 상태·중복 / 429 시도 초과 / 500 처리 중 오류(변경 없음)로 구분합니다.

## 03. 구현과 설계 결정

### 3-1. 구조

```
브라우저(Vue) ─ api.js ─▶ Express (app.js: 라우트·입력 검사)
                              │
                              ▼
               market.js / reports.js / admin.js … (업무 규칙·상태 전이)
                              │  transaction()
                              ▼
                     SQLite 파일 (node:sqlite, WAL)
```

서버 하나가 API와 빌드된 화면을 같은 포트에서 제공합니다(`server.js`). 화면은 `/api`를 상대 경로로 부르므로 배포 주소가 바뀌어도 코드를 고칠 필요가 없습니다.

### 3-2. 선택한 방법과 이유

| 결정 | 이유 |
| --- | --- |
| **sql.js → Node 내장 `node:sqlite`** | 과제 2의 sql.js는 메모리 DB를 통째로 파일에 덮어써서, 여러 테이블을 바꾸는 도중 실패하면 일부만 저장될 위험이 있었습니다. node:sqlite는 실제 파일 DB에서 `BEGIN IMMEDIATE … COMMIT/ROLLBACK`을 지원하고 설치할 네이티브 모듈도 없어 JCloud 배포가 쉽습니다. |
| **조건부 UPDATE + `mustChange()`** | `UPDATE … WHERE id=? AND status='PENDING'` 후 바뀐 행이 1개가 아니면 409. 수락 버튼을 두 번 눌러도, 두 요청이 겹쳐도 상태는 한 번만 바뀝니다. |
| **부분 UNIQUE 인덱스** | "진행 중 요청은 한 사람당 하나", "수락된 요청은 교재당 하나"를 코드 검사뿐 아니라 DB 제약으로도 보장합니다(최종 방어선). |
| **Idempotency-Key** | 등록 버튼 연타·네트워크 재전송에 대비해, 폼 제출마다 UUID를 보내고 같은 키면 처음 응답을 그대로 돌려줍니다. |
| **알림을 같은 트랜잭션에** | 상태 변경이 롤백되면 알림도 남지 않아 "수락됐다는 알림은 왔는데 실제로는 대기중" 같은 불일치가 없습니다. |
| **숨김은 상태와 별도 플래그** | 관리자 숨김을 거래 상태에 섞으면 상태전이도가 복잡해집니다. `hidden`을 따로 두어 거래 흐름과 운영 조치를 분리했습니다. |
| **고장 주입(failpoint)** | "처리 도중 오류" 상황을 테스트하려고, 테스트에서만 켜지는 `failpoint()`를 트랜잭션 중간에 넣었습니다. |
| **토큰은 sessionStorage** | 과제 2는 메모리에만 두어 새로고침하면 로그아웃됐습니다. 거래 서비스는 화면 이동·새로고침이 잦아 탭 단위로 유지하되, 탭을 닫으면 사라지게 했습니다. |
| **해시 라우팅** | `#/c/ENG/MAJOR`처럼 주소에 상태가 남아 새로고침·뒤로가기가 되고, 서버에 별도 라우팅 설정이 필요 없습니다. |

### 3-3. 재사용 범위 (과제 2 → 텀프로젝트)

저장소의 첫 커밋이 과제 2 코드를 그대로 가져온 것이라, 이후 커밋에서 무엇이 바뀌었는지 기록으로 확인할 수 있습니다.

| 파일 | 구분 | 내용 |
| --- | --- | --- |
| `backend-express/src/errors.js` | 그대로 재사용 | `ApiError(status, code, message)` |
| `backend-express/src/auth.js` | 수정 재사용 | HS256 발급·검증 로직 유지. 사용자 조회를 DB로, 역할 검사·정지 계정 차단 추가 |
| `backend-express/src/app.js` | 수정 재사용 | 오류 응답 형식·핸들러 유지. 게시판 라우트를 거래 API로 전부 교체 |
| `backend-express/src/validate.js` | 수정 재사용 | 과제 2의 `fields()`를 정수·열거형·선택 필드 지원으로 확장 |
| `backend-express/src/users.js` | 교체 | 고정 계정 2개 → DB 회원가입, scrypt 해시(타이밍 공격 대비 방식은 유지) |
| `backend-express/src/store.js` | 삭제 | sql.js 게시글 저장소 → `db.js`(node:sqlite)와 각 서비스로 대체 |
| `frontend-vue/src/api.js` | 수정 재사용 | `request()`, Bearer 헤더, 401 처리 유지. 세션 저장·멱등 키·전체 개수 처리 추가 |
| `frontend-vue/src/style.css` | 수정 재사용 | 색·카드·버튼 기본 스타일 유지, 화면 요소 추가 |
| `frontend-vue/vite.config.js` | 그대로 재사용 | `/api` 프록시 |
| `market.js`, `reports.js`, `reviews.js`, `admin.js`, `courses.js`, `favorites.js`, `notifications.js`, `idempotency.js`, `throttle.js`, `failpoints.js`, `db.js` | 새로 작성 | 업무 규칙, 상태 전이, 트랜잭션, 부가 기능 |
| `frontend-vue/src/components/*` (19개), `ui.js` | 새로 작성 | 게시판 단일 화면 → 단과대학·목록·상세·등록·관리자 등 |
| `test/*` (13개 파일, 87개), `e2e/flow.mjs` | 새로 작성 | 과제 2는 교수님 제공 검사 프로그램만 사용 |

### 3-4. 개발 중 해결한 문제

1. **수락 중간 실패 시 일부만 저장될 위험** — sql.js 구조에서는 트랜잭션을 보장하기 어려워 node:sqlite로 바꾸고, failpoint 테스트로 롤백을 확인했습니다. 롤백 코드를 일부러 `COMMIT`으로 바꾸면 해당 테스트 2개가 실패하는 것도 확인했습니다.
2. **관리자 판매글 목록이 비어 보이는 버그** — 버튼 연타 방지용 `run()`이 "처리 중이면 새 작업 무시"라서, 관리자 화면에서 통계와 목록을 동시에 불러올 때 목록 요청이 버려졌습니다. 화면 흐름 테스트에서 발견했고, 조회용 `fetchData()`를 따로 만들어 해결했습니다.
3. **같은 이름 과목 칩 중복** — "자료구조"가 두 학과에 있어 바로가기가 두 번 나왔습니다. 이름 기준으로 한 번만 보이게 고쳤습니다.
4. **테스트의 검색어 오작동** — `LIKE`가 영문 대소문자를 구분하지 않아 `q=A`가 저자 "Silberschatz"까지 찾았습니다. 테스트가 제목 대신 정렬 결과로 대상을 고르도록 고쳤습니다.
5. **성공 메시지가 화면을 옮겨도 남는 문제** — 성공 메시지는 5초 뒤 또는 화면 이동 시 닫히게 했습니다(오류는 남김).
6. **기존 DB 파일과 새 컬럼** — 단과대학·구분 컬럼을 추가하면서 이미 만들어진 DB에서도 동작하도록 `PRAGMA table_info`로 확인 후 `ALTER TABLE`하는 마이그레이션을 넣었습니다.

## 04. 검증 결과

### 4-1. 자동화 테스트

`npm test`는 테스트마다 메모리 DB로 서버를 새로 띄우고 실제 HTTP 요청을 보내 응답과 **DB에 남은 값**을 함께 확인합니다. 총 **87개, 전부 통과**(약 6초). GitHub Actions에서도 푸시마다 Node 22·24로 린트·테스트·빌드를 실행합니다.

| 범주 | 준비 상태 | 수행 동작 | 예상 결과 | 실제 |
| --- | --- | --- | --- | --- |
| 정상 | 판매자·구매자, 교재 1권 | 등록 → 요청 → 수락 → 완료 | 교재 `SOLD`, 요청 `COMPLETED`, 이력 4건 | 통과 |
| 정상 | 같은 교재에 요청 2건 | 판매자가 1건 수락 | 수락 1건 `ACCEPTED`, 나머지 `REJECTED` | 통과 |
| 권한 | 대기 요청 1건 | 구매자가 수락·거절·수정·삭제·판매 중지 | 모두 403, 요청 `PENDING`·가격 그대로 | 통과 |
| 권한 | 구매자 A의 요청 | 제삼자·판매자가 취소 | 403, 요청 그대로 | 통과 |
| 권한 | 일반 회원 | 신고 처리·숨김·회원 정지·통계 | 403 | 통과 |
| 권한 | 정지된 회원 | 기존 토큰으로 API, 다시 로그인 | 403 `ACCOUNT_SUSPENDED` | 통과 |
| 상태 | 예약중 교재 | 다른 구매자 요청 | 409, 요청 레코드 0건 | 통과 |
| 상태 | 취소된 요청 | 판매자 수락 | 409, 교재 `ON_SALE` 유지 | 통과 |
| 상태 | 거래 완료 교재 | 수정·삭제·중지·해제·완료·취소·요청 7가지 | 모두 409, 상태 그대로 | 통과 |
| 상태 | 예약중 교재 | 판매자 가격 수정 | 409, 가격 그대로 | 통과 |
| 상태 | 요청 기록 있는 교재 | 삭제 | 409 `HAS_REQUESTS` (판매 중지 안내) | 통과 |
| 입력 | - | 제목 공백·음수 가격·문자 가격·없는 등급·`status` 필드 끼워넣기·깨진 JSON | 400, 저장 0건 | 통과 |
| 입력 | - | 회원가입 시 `role: ADMIN` 끼워넣기 | 400, 관리자 0명 | 통과 |
| 중복 | 교재 1권 | 같은 구매자가 요청 5번 **동시** 전송 | 201 1개 + 409 4개, 레코드 1건 | 통과 |
| 중복 | 대기 요청 1건 | 수락 2번 동시 | 200 1개 + 409 1개, 이력 `ACCEPT` 1건 | 통과 |
| 중복 | - | 같은 `Idempotency-Key`로 등록 2번 | 교재 1건, 두 번째는 같은 응답 재전송 | 통과 |
| 중복 | 거래 완료 | 후기 3번 동시 | 1건만 저장 | 통과 |
| 처리 도중 오류 | 대기 요청 2건 | 수락 중 요청 변경 직후 강제 오류 | 500, 두 요청 `PENDING`·교재 `ON_SALE`·이력·알림 0건 (롤백) | 통과 |
| 처리 도중 오류 | 예약중 | 완료 중 강제 오류 | 요청 `ACCEPTED`·교재 `RESERVED` 유지 | 통과 |
| 처리 도중 오류 | 신고 1건 | 신고 처리 중 강제 오류 | 신고 `OPEN`·글 공개 유지 | 통과 |
| 보안 | - | 비밀번호 저장값 확인, 변조 토큰 | 평문 아님(32바이트 해시), 401 | 통과 |
| 보안 | 가짜 시계 | 5번 로그인 실패 → 6번째(맞는 비밀번호) → 10분 후 | 429 → 10분 후 200 | 통과 |

롤백 테스트가 실제로 의미 있는지 확인하려고 `transaction()`의 `ROLLBACK`을 `COMMIT`으로 바꿔 실행해 보았고, 처리 도중 오류 테스트 2개가 실패하는 것을 확인한 뒤 되돌렸습니다.

### 4-2. 화면 확인

`e2e/flow.mjs`가 실제 Chrome으로 아래 순서를 따라가며 캡처를 남깁니다. 시드 데이터 기준으로 모든 단계를 통과했습니다.

| 단계 | 확인 내용 | 캡처 |
| --- | --- | --- |
| 1 | 단과대학 카드에 판매중 권수가 구분별로 표시됨 | ![](screenshots/01_단과대학.png) |
| 2 | 공과대학 → 전공 탭, 과목 바로가기 | ![](screenshots/02_공과대학_전공.png) |
| 3 | 구매 요청 후 "요청 취소" 버튼으로 바뀜 | ![](screenshots/03_구매요청.png) |
| 4 | 판매자 수락 → 예약중, 진행 기록에 자동 거절 표시 | ![](screenshots/04_수락_예약.png) |
| 5 | 다른 구매자에게는 요청 폼 대신 "예약중" 안내 | ![](screenshots/05_예약중_요청불가.png) |
| 6 | 거래 완료 후 구매자 후기(별점) | ![](screenshots/06_거래완료_후기.png) |
| 7 | 관리자 신고함 | ![](screenshots/07_관리자_신고함.png) |
| 8 | 모바일 화면(390px) | ![](screenshots/08_모바일.png) |

새로고침 후에도 상태가 유지되는지(DB 저장), 버튼을 숨겨도 서버가 막는지(위 권한 테스트)도 함께 확인했습니다.

### 4-3. 알려진 오류·제한사항

- 한 서버 프로세스와 SQLite 파일 하나를 전제로 합니다. 서버를 여러 대로 늘리면 DB를 바꿔야 합니다.
- 서버 측 로그아웃(토큰 폐기 목록)이 없어 로그아웃 후에도 토큰은 만료(2시간)까지 유효합니다. 정지된 계정은 매 요청마다 확인해 막습니다.
- 로그인 시도 제한은 이메일 기준이라 IP 기준 공격은 막지 않습니다.
- 계정 정지 시 이미 예약중인 거래는 자동으로 풀지 않습니다(상대방 취소 또는 관리자 조치).
- 과목 목록은 대표 과목 358개로, 학교 전체 교과목은 아닙니다.
- 알림은 30초 간격 확인이라 즉시 뜨지 않습니다.

<!-- section:05 -->
